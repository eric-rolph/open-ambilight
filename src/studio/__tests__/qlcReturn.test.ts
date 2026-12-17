import { expect, it } from 'vitest';
import { qlcInventory } from '../qlcReturn';

const fixture = (id: number) => `<Fixture><ID>${id}</ID><Name>Dim ${id}</Name>
  <Manufacturer>Generic</Manufacturer><Model>Dim</Model><Mode>Duo</Mode><Universe>0</Universe>
  <Address>${id * 2}</Address><Channels>2</Channels></Fixture>`;
const scene =
  '<Function ID="4" Type="Scene"><FixtureVal ID="1">0,7,1,219</FixtureVal><FixtureVal ID="0">0,8</FixtureVal></Function>';
const chaser = '<Function ID="5"><Step>4</Step><Step>9</Step></Function>';
const xml = `<Workspace><Engine>${fixture(1)}${fixture(0)}${scene}${chaser}
  <InputOutputMap><Universe ID="0"><Output Plugin="ArtNet" Line="0"/></Universe></InputOutputMap>
  </Engine><VirtualConsole><Button Caption="secret"><Function ID="4"/></Button></VirtualConsole>
  <Other><Link>C:/private.wav</Link></Other></Workspace>`;
const read = (s: string) => qlcInventory(new TextEncoder().encode(s));
const source = read(xml);

it('uses native fixture keys and reports only numeric patch data in public rows', () => {
  expect(source.rows).toEqual([
    ['Fixture 1 patch', [1, 3, 2]],
    ['Fixture 0 patch', [1, 1, 2]],
  ]);
  expect(source.guards.every(([k]) => k.startsWith('Settings / '))).toBe(true);
  const result = read(xml.replace('<Address>2', '<Address>6'));
  expect(result.rows[0]).toEqual(['Fixture 1 patch', [1, 7, 2]]);
  expect(result.guards).toEqual(source.guards);
});
it('ignores attribute, fixture, function and scene pair reordering', () => {
  const result = read(
    xml
      .replace(fixture(1) + fixture(0), fixture(0) + fixture(1))
      .replace(scene + chaser, chaser + scene)
      .replace('ID="4" Type="Scene"', 'Type="Scene" ID="4"')
      .replace('0,7,1,219', '1,219, 0,7')
      .replaceAll('><', '>\r\n  <'),
  );
  expect(new Map(result.rows)).toEqual(new Map(source.rows));
  expect(new Map(result.guards)).toEqual(new Map(source.guards));
});
it('keeps independent guards for scene levels, scripts, bindings, routing and unrecognized settings', () => {
  for (const [before, after, key] of [
    ['0,7,1,219', '0,7,1,218', 'Function 4 / fixture 1 levels'],
    ['<Step>4</Step><Step>9', '<Step>9</Step><Step>4', 'Function 5'],
    ['Line="0"', 'Line="1"', 'Engine and routing'],
    ['secret', 'other', 'VirtualConsole'],
    ['C:/private.wav', 'D:/private.wav', 'Workspace'],
    ['<Model>Dim', '<Model>Other', 'Fixture 1 profile and settings'],
    ['<Step>4', '<Script>msg()</Script><Step>4', 'Function 5'],
  ]) {
    const record = read(xml.replace(before, after));
    const guards = new Map(record.guards);
    expect(
      source.guards.filter(([k, v]) => JSON.stringify(guards.get(k)) !== JSON.stringify(v)).map(([k]) => k),
    ).toEqual(['Settings / ' + key]);
  }
});
it('rejects duplicate keys, malformed values and excessive XML depth', () => {
  for (const input of [
    xml.replace(chaser, chaser + chaser),
    xml.replace('ID="0">0,8', 'ID="1">0,8'),
    ...['0,1,0,1', '0,256', '0', '0,NaN'].map((v) => xml.replace('0,8', v)),
    xml.replace('C:/private.wav', '<X>'.repeat(97) + '</X>'.repeat(97)),
  ])
    expect(() => read(input)).toThrow();
});
