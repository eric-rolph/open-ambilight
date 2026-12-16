import { expect, it, describe } from 'vitest';
import { maProgramming } from '../maProgramming';
import { parseMaObjectXml, saveMaObjects } from '../maObjects';
import { createShow } from '../presets';

const enc = (s: string) => new TextEncoder().encode(s);
const xml = (contents: string, settings = 'Tracking="Yes"', orphan = '') =>
  '<GMA3 DataVersion="2.5.1.1"><Sequence Guid="A" ' +
  settings +
  '>' +
  contents +
  '</Sequence>' +
  orphan +
  '</GMA3>';
const cue = (id: string, parts = '', properties = '') =>
  '<Cue No="' + id + '" Name="Call ' + id + '" ' + properties + '>' + parts + '</Cue>';
const part = (id: string, body = '', properties = '') =>
  '<Part No="' + id + '" Name="Part ' + id + '" ' + properties + '>' + body + '</Part>';
const phaser = (id: string, level = '50', settings = '') =>
  '<Phaser Attribute="Dimmer" IDType="2" ID="' +
  id +
  '" Selective="Universal" ' +
  settings +
  '><Step Function="Dimmer" Absolute="' +
  level +
  '" RelativePhys="0" Trans="100"/></Phaser>';
const preset = (data: string) => '<PresetData>' + data + '</PresetData>';
const data = (s: string) => {
  const parsed = parseMaObjectXml(enc(s));
  if (!parsed || parsed.kind !== 'sequence') throw Error('Expected sequence.');
  return maProgramming(parsed.object);
};
const records = (s: string) => {
  const { rows, guards } = data(s);
  const entries = [...rows, ...guards];
  expect(new Set(entries.map(([id]) => id)).size).toEqual(entries.length);
  return Object.fromEntries(entries);
};
const primary =
  cue(
    '1',
    part('0', preset(phaser('11') + phaser('12', '70')), 'Guid="B" CueFade="2.500" Command="opaque"'),
    'Guid="C" TrigType="Go"',
  ) +
  cue('2') +
  cue('3');
describe('grandMA3 programming preservation and tracking', () => {
  it('keeps integer cue counts independent of defaults, release rows and sequence settings', () => {
    const source = xml('<Cue Name="OffCue" Release="Yes"/><Cue No=" 0"/>' + primary + cue('2.25') + '<Cue/>');
    const inventory = data(source);
    expect(inventory.rows.map(([key]) => key)).toEqual(['Cue 1', 'Cue 2', 'Cue 3']);
    expect(records(source)).toHaveProperty('OffCue / Cue settings');
    expect(records(source)['Cue 2.25']).toBeDefined();
    expect(records(source)['Unnumbered cue 1']).toBeDefined();
    expect(records(source.replace('Release="Yes"', 'Release="No"'))).not.toEqual(records(source));
  });
  it('accepts regenerated object identities, relinked local GUIDs, numeric and time formatting', () => {
    const source = xml(
      primary.replace('Command="opaque"', 'TargetGuid="C" Command="opaque"'),
      'Tracking="Yes" Name="Nightfall 32"',
    );
    const after = source
      .replace('Nightfall 32', 'Nightfall 33')
      .replaceAll(/Guid="([ABC])"/g, 'Guid="New-$1"')
      .replace('2.500', '0m02.50')
      .replace('Absolute="50"', 'Absolute="50.0000"')
      .replace('No="1" Name="Call', 'No=" 001.000" Name="Call')
      .replace('Attribute="Dimmer" IDType="2"', 'IDType="2" Attribute="Dimmer"');
    expect(records(source)).toEqual(records(after));
    expect(data(after).notes.join(' ')).toContain('Nightfall 33');
    expect(records(after.replace('TargetGuid="New-C"', 'TargetGuid="New-A"'))).not.toEqual(records(source));
  });
  it('indexes values by owner and channel even when reordered, without normalizing step order', () => {
    const source = xml(primary);
    expect(records(source)).toEqual(
      records(source.replace(phaser('11') + phaser('12', '70'), phaser('12', '70') + phaser('11'))),
    );
    const stepped = source.replace('</Phaser>', '<Step Absolute="12"/></Phaser>');
    expect(records(stepped)).not.toEqual(records(source));
    expect(
      records(
        stepped.replace('Absolute="50"', 'Absolute="12"').replace('Absolute="12"/>', 'Absolute="50"/>'),
      ),
    ).not.toEqual(records(stepped));
  });
  it.each([
    ['Tracking="Yes"', 'Tracking="No"'],
    ['TrigType="Go"', 'TrigType="Follow"'],
    ['CueFade="2.500"', 'CueFade="2.501"'],
    ['Command="opaque"', 'Command="opaque "'],
    ['RelativePhys="0"', 'RelativePhys="0.001"'],
    ['Trans="100"', 'Trans="99"'],
    ['Absolute="50"', 'Absolute="50.00000000000000001"'],
    ['ID="11"', 'ID="13"'],
    ['No="0"', 'No="1"'],
    ['Command="opaque"', 'Release="Yes"'],
  ])('flags a changed field %s → %s', (before, after) => {
    const source = xml(primary);
    expect(records(source.replace(before, after))).not.toEqual(records(source));
  });
  it('retains ordered parts when IDs are absent and accepts reordered explicitly numbered parts', () => {
    const a = part('1', preset(phaser('23'))),
      b = part('2');
    expect(records(xml(cue('1', a + b)))).toEqual(records(xml(cue('1', b + a))));
    const x = '<Part Name="Front"/>',
      y = '<Part Name="Back"/>';
    expect(records(xml(cue('1', x + y)))).not.toEqual(records(xml(cue('1', y + x))));
    expect(() => records(xml(cue('1', a + a)))).toThrow(/Duplicate/);
    expect(() => records(xml(primary + cue('1.5') + cue('1.50')))).toThrow(/Duplicate/);
  });
  it('tracks direct values through fractional inserts until replacement or release, with no wrap', () => {
    const source = xml(
      primary +
        cue('2.25') +
        cue('4', part('1', preset(phaser('11', '80')))) +
        cue('5') +
        cue('6', '', 'Release="Yes"') +
        cue('7'),
    );
    const spans = Object.entries(records(source)).filter(([id]) => id.includes('/ Phaser '));
    expect(spans).toHaveLength(3);
    expect(spans.map(([, v]) => (v as { through: string }).through)).toEqual(['Cue 3', 'Cue 5', 'Cue 5']);
    const paused = records(source.replace('Tracking="Yes"', 'Tracking="No"'));
    expect(paused[spans[0][0]]).toMatchObject({ through: 'Cue 1' });
    expect(paused[spans[2][0]]).toMatchObject({ through: 'Cue 4' });
  });
  it('retains duplicate phasers and orphan blocks without merging them into one value', () => {
    const orphan = '<Vendor Resource="X"><Cue No="12"><Phaser Guid="Opaque"/></Cue></Vendor>';
    const source = xml(
      cue('1', part('1', preset(phaser('1') + phaser('1', '99')))) + '<Part Unknown="Y"/>',
      '',
      orphan,
    );
    expect(data(source).notes.join(' ')).toContain('tracking key');
    expect(records(source.replace('99', '98'))).not.toEqual(records(source));
    expect(records(source.replace(orphan, ''))).not.toEqual(records(source));
    expect(records(source.replace('Opaque', 'Other'))).not.toEqual(records(source));
    expect(records(source.replace('Unknown="Y"', 'Unknown="Z"'))).not.toEqual(records(source));
  });
  it('reports a change in preset block membership even when the set of stored values matches', () => {
    const a = preset(phaser('1')),
      b = preset(phaser('2'));
    const make = (body: string) => records(xml(cue('1', part('0', body))));
    expect(make(a + b)).not.toEqual(make(b + a));
  });
  it('checks opaque recipe, dependency and extension payloads without executing commands', () => {
    const source = xml(
      cue(
        '1',
        part(
          '1',
          '<PhaserRecipe><DependencyExport><Dependency Address="A"/></DependencyExport><PhaserRecipeSteps><PhaserRecipeStep><PhaserRecipeValueSource RawValueAbs="  20"/></PhaserRecipeStep></PhaserRecipeSteps></PhaserRecipe><v:Extra xmlns:v="urn:custom" Guid="U"><![CDATA[code();]]></v:Extra>',
        ),
      ),
    );
    for (const [a, b] of [
      ['Address="A"', 'Address="B"'],
      ['  20', '  30'],
      ['code();', 'more();'],
      ['Guid="U"', 'Guid="V"'],
    ])
      expect(records(source.replace(a, b))).not.toEqual(records(source));
    const saved = saveMaObjects(createShow(), enc(source));
    const parsed = parseMaObjectXml(saved)!;
    expect(maProgramming(parsed.object).guards).toEqual(data(source).guards);
  });
  it('rejects ambiguous references and oversized nesting', () => {
    const ambiguous = xml(cue('1', part('0', '', 'Guid="A" TargetGuid="A"')));
    expect(() => data(ambiguous)).toThrow(/Ambiguous/);
    expect(() => data(xml(cue('1', '<x>'.repeat(70) + '</x>'.repeat(70))))).toThrow(/64 levels/);
  });
});
