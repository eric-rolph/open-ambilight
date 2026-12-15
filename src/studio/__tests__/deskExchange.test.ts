import { expect, it } from 'vitest';
import { reviewDesk, saveDesk, scanDesk } from '../deskExchange';
import { createShow, fixture } from '../presets';
import { productionNightfall } from '../nightfallRig';
import { buildPatch } from '../patch';

const enc = (text: string) => new TextEncoder().encode(text);
const csv = (body: string, header = 'CHANNEL,FIXTURE_TYPE,ADDRESS,LABEL') =>
  'START_CHANNELS,,,\r\n' + header + '\r\n' + body + '\r\nEND_CHANNELS,,,\r\n';

function dimmers(count: number) {
  const show = createShow('blank');
  show.fixtures = Array.from({ length: count }, (_, i) =>
    fixture('spot', 'floor', 0.1, 0.2, 0.3, { profile: 'dimmer', dmxUniverse: 5, dmxChannel: i + 1 }),
  );
  return show;
}

it('updates all 400 Red Rocks addresses, with 101 universes, all cells, cues and slot maps intact', () => {
  const s = productionNightfall(false, 'redrocks');
  const before = buildPatch(s.fixtures);
  const make = (change: number) =>
    enc(
      csv(
        before.rows
          .slice()
          .reverse()
          .map(({ fixture: f, channels }, i) =>
            [
              400 - i,
              f.personality!.name,
              f.dmxUniverse + change + '/' + f.dmxChannel + '<' + (f.dmxChannel + channels - 1),
              f.name,
            ].join(','),
          )
          .join('\r\n'),
      ),
    );
  const source = make(1);
  const check = reviewDesk(s, source);
  expect(check.rows).toBe(400);
  expect(check.changed).toBe(400);
  expect(check.show.cues).toBe(s.cues);
  expect(check.show.effects).toBe(s.effects);
  expect(check.show.set).toBe(s.set);
  expect(
    check.show.fixtures.every(
      (f, i) =>
        f.personality === s.fixtures[i].personality && f.dmxUniverse === s.fixtures[i].dmxUniverse + 1,
    ),
  ).toBe(true);
  const after = buildPatch(check.show.fixtures);
  expect(after.valid).toBe(true);
  expect(after.pixels).toBe(9600);
  expect(after.channels).toBe(before.channels);
  expect(after.universes).toEqual(Array.from({ length: 101 }, (_, i) => i + 2));
  expect(saveDesk(check.show, source)).toEqual(source);
  const saved = saveDesk(s, source);
  expect(saved).toEqual(make(0));
  expect(reviewDesk(s, saved).changed).toBe(0);
});

it('rewrites only changed numeric spans of a multisection sheet with quoted records and blank channels', () => {
  const file =
    '\uFEFFSTART_LEVELS\r\nTARGET,LEVEL\r\n1,100\r\nEND_LEVELS\r\n' +
    csv(
      '9,,Type,Unknown\r\r\n1," 513 ",Source_4,"Front, ""left""\r\nwing"\r\r\n2,5/2,Dimmer,Test',
      'CHANNEL,ADDRESS,FIXTURE_TYPE,LABEL',
    ) +
    'START_SHOWCONTROL\nTARGET,MODE\nEND_SHOWCONTROL';
  const data = enc(file);
  const show = dimmers(3);
  const scan = scanDesk(data);
  expect(scan.unpatched).toBe(1);
  expect(scan.preview[1]).toMatchObject({ number: 1, address: '2/1', name: 'Front, "left"\r\nwing' });
  const result = reviewDesk(show, data);
  expect(result.rows).toBe(2);
  expect(result.changed).toBe(1);
  expect(result.preview[0]).toMatchObject({ before: '5/1', after: '2/1' });
  expect(result.show.fixtures[2]).toBe(show.fixtures[2]);
  expect(result.warnings.join(' ')).toContain('Other sections');
  expect(saveDesk(result.show, data)).toEqual(data);
  expect(saveDesk(show, data)).toEqual(enc(file.replace(' 513 ', ' 2049 ')));
});

it('accepts only numeric MVR identifiers still attached to their source fixture', () => {
  const show = dimmers(2);
  const [a, b] = show.fixtures;
  a.mvr = { sourceId: a.id, fixtureIdNumeric: 123 };
  b.mvr = { sourceId: b.id, fixtureId: '456' };
  const file = enc(csv('456,Dimmer,2/9<2/9,Right\n123,Dimmer,1/7<7,Left'));
  expect(reviewDesk(show, file).show.fixtures.map((f) => f.dmxChannel)).toEqual([7, 9]);
  expect(new TextDecoder().decode(saveDesk(show, file))).toContain(
    '456,Dimmer,5/2<5/2,Right\n123,Dimmer,5/1<1,Left',
  );
  b.mvr.sourceId = 'old';
  expect(() => saveDesk(show, file)).toThrow(/no matching/);
  b.mvr = { sourceId: b.id, fixtureIdNumeric: 123 };
  expect(() => reviewDesk(show, file)).toThrow(/Ambiguous/);
});

it.each(['latin', 'utf-16le', 'utf-16be'])('preserves %s and arbitrary labels', (format) => {
  function convert(text: string) {
    if (format === 'latin') return Uint8Array.from(text, (c) => c.charCodeAt(0));
    const bytes = new Uint8Array((text.length + 1) * 2),
      view = new DataView(bytes.buffer);
    const s = '\uFEFF' + text;
    for (let i = 0; i < s.length; i++) view.setUint16(i * 2, s.charCodeAt(i), format === 'utf-16le');
    return bytes;
  }
  const s = dimmers(1);
  const text = csv('1,Custom,1/30,Café');
  const data = convert(text);
  expect(scanDesk(data).preview[0].name).toBe('Café');
  expect(saveDesk(s, data)).toEqual(convert(text.replace('1/30', '5/1')));
});

it('rejects footprint changes, unrepresented fixtures, and overlap with a disabled fixture', () => {
  const s = dimmers(2);
  s.fixtures[1].enabled = false;
  const data = enc(csv('1,Dimmer,5/2,Truss'));
  expect(() => reviewDesk(s, data)).toThrow(/Overlap/);
  for (const action of [reviewDesk, saveDesk]) {
    expect(() => action(s, enc(csv('1,Other,1/1<18,Truss')))).toThrow(/18 slots/);
    expect(() => action(s, enc(csv('123,Dimmer,2/4,Other')))).toThrow(/no matching/);
    expect(() => action(s, enc(csv('1,Dimmer,,Other')))).toThrow(/No patched/);
  }
  expect(s.fixtures[0].dmxChannel).toBe(1);
});

it('refuses to split a patched strip at a universe boundary', () => {
  const s = createShow('strip120');
  expect(() => reviewDesk(s, enc(csv('1,Strip,1/200,Test')))).toThrow(/splits/);
});

it.each([
  csv('1,Dimmer,1/1,One\n1,Dimmer,1/2,Two'),
  csv('1,Dimmer,1/1,"Open'),
  csv('2,Dimmer,1/1,X', 'CHANNEL,FIXTURE_TYPE,CHANNEL,LABEL'),
  csv('2,Dimmer,1/2,2', 'CHANNEL,FIXTURE_TYPE,ADDRESS,PART'),
  ...[
    '2/0',
    '0',
    '0/1',
    '1/513',
    '32769/1',
    '1/1<2/3',
    '1/5<4',
    '513<1025',
    '1/1+2/2',
    '1/1 1/2',
    '=1+2',
  ].map((v) => csv('1,Dimmer,' + v + ',Label')),
  'START_CHANNELS\nCHANNEL,FIXTURE_TYPE,ADDRESS\n1,Dimmer,8',
  'CHANNEL,FIXTURE_TYPE,ADDRESS\n1,Dimmer,1',
  new Uint8Array(16 * 1024 * 1024 + 1),
  new Uint8Array([255, 254, 65]),
])('rejects invalid console input %#', (file) => {
  expect(() => scanDesk(typeof file === 'string' ? enc(file) : file)).toThrow();
});
