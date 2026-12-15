import { expect, it } from 'vitest';
import { newQlc, reviewQlc, saveQlc, scanQlc } from '../qlcExchange';
import { createShow, fixture } from '../presets';
import { productionNightfall } from '../nightfallRig';
import { buildPatch } from '../patch';

const encode = (text: string) => new TextEncoder().encode(text);
function dimmers() {
  const show = createShow('blank');
  show.fixtures = ['Écho & Sky > 1', 'Rear ⛰'].map((name, i) =>
    fixture('spot', 'floor', 0.2, 0.2, 0.2, { name, profile: 'dimmer', dmxUniverse: 3, dmxChannel: i + 6 }),
  );
  return show;
}
const workspace = (fixtures: string) =>
  '\uFEFF<!DOCTYPE Workspace>\r\n<Workspace xmlns="http://www.qlcplus.org/Workspace">\r\n <Engine>\r\n' +
  fixtures +
  '<Function Type="Scene" ID="1"><FixtureVal ID="0">0,250</FixtureVal><Address>2</Address><![CDATA[<Fixture><Address>3</Address></Fixture>]]></Function>\r\n</Engine>\r\n<VirtualConsole/>\r\n</Workspace>';
const row = (id: number, name: string, u: number, c: number, width = 1) =>
  '<Fixture><Manufacturer>Demo</Manufacturer><Model>Spot</Model><Mode>Basic</Mode><ID>' +
  id +
  '</ID><Name>' +
  name +
  '</Name><Universe>' +
  u +
  '</Universe>\r\n<Address> ' +
  c +
  ' </Address><Channels>' +
  width +
  '</Channels></Fixture>\r\n';

it('preserves BOM, line endings, spacing, scripts, functions and non-patch address text', () => {
  const show = dimmers();
  const src = encode(workspace(row(4001, 'Rear ⛰', 8, 2) + row(0, 'Écho &amp; Sky &gt; 1', 0, 0)));
  const result = reviewQlc(show, src);
  expect(scanQlc(src).preview[0]).toMatchObject({ number: 4002, width: 1, address: '9/3' });
  expect(result.preview[0]).toMatchObject({ number: 2, before: '3/7', after: '9/3' });
  expect(result.show.fixtures.map((f) => f.dmxChannel)).toEqual([1, 3]);
  expect(result.show.cues).toBe(show.cues);
  expect(result.changed).toBe(2);
  expect(saveQlc(result.show, src)).toEqual(src);
  expect(saveQlc(show, src)).toEqual(
    encode(workspace(row(4001, 'Rear ⛰', 2, 6) + row(0, 'Écho &amp; Sky &gt; 1', 2, 5))),
  );
});
it('can generate a minimal dimmer-only workspace without routing or scripts', () => {
  const s = dimmers();
  const file = newQlc(s);
  expect(reviewQlc(s, file).changed).toBe(0);
  expect(new TextDecoder().decode(file)).not.toMatch(/<Output|<Input|<Function/);
  s.fixtures[0].profile = 'rgb';
  expect(() => newQlc(s)).toThrow();
});
it('rejects external entities, malformed identities, ambiguous matching, split fixtures and conflicting addresses', () => {
  const s = dimmers(),
    a = row(0, 'Rear ⛰', 0, 0);
  for (const body of [
    a + a,
    a + row(2, 'Rear ⛰', 1, 1),
    a + row(1, 'Unmatched', 0, 1),
    row(0, 'Rear ⛰', 0, 511, 2),
    row(0, 'Rear ⛰', 0, 0, 2),
    a.replace('<Name>', '<ID>2</ID><Name>'),
    a.replace('<Name>', '<CrossUniverse>True</CrossUniverse><Name>'),
    row(0, 'Rear ⛰', 2, 5),
    a.replace('<Address>', '<Address><!--comment-->'),
  ])
    expect(() => reviewQlc(s, encode(workspace(body)))).toThrow();
  expect(() =>
    scanQlc(encode(workspace(a).replace('<!DOCTYPE Workspace>', '<!DOCTYPE Workspace SYSTEM "remote">'))),
  ).toThrow();
  expect(() =>
    scanQlc(
      encode(workspace(a).replace('<!DOCTYPE Workspace>', '<!DOCTYPE Workspace [<!ENTITY a "test">]>')),
    ),
  ).toThrow();
});
it('round-trips all 400 Red Rocks label-matched footprints with 101 universes and 9600 pixels', () => {
  const show = productionNightfall(false, 'redrocks');
  const patch = buildPatch(show.fixtures);
  const make = (offset: number) =>
    encode(
      workspace(
        patch.rows
          .map(({ fixture: f, channels }, i) =>
            row(1000 + i, f.name, f.dmxUniverse - 1 + offset, f.dmxChannel - 1, channels),
          )
          .reverse()
          .join(''),
      ),
    );
  const data = make(1);
  const result = reviewQlc(show, data);
  expect(result.changed).toBe(400);
  expect(result.show.effects).toBe(show.effects);
  expect(result.show.fixtures.every((f, i) => f.personality === show.fixtures[i].personality)).toBe(true);
  const next = buildPatch(result.show.fixtures);
  expect(next.valid).toBe(true);
  expect(next.universes).toHaveLength(101);
  expect(next.pixels).toBe(9600);
  expect(saveQlc(show, data)).toEqual(make(0));
  expect(reviewQlc(show, saveQlc(show, data)).changed).toBe(0);
});
