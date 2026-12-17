import { expect, it } from 'vitest';
import { gzipSync, strToU8 } from 'fflate';
import { checkReturn } from '../nativeReturn';
import { productionNightfall } from '../nightfallRig';
import { saveAbleton } from '../abletonExchange';

const show = productionNightfall(false, 'redrocks');
const zip = (s: string) => gzipSync(strToU8(s), { mtime: 0 });
const marker = (id: number) =>
  `<Locator Id="${id}"><Time Value="${id}" /><Name Value="private${id}" /><Annotation Value="client"/></Locator>`;
const set = (markers = marker(7) + marker(5)) => `<Ableton MinorVersion="12.0_12402">
<LiveSet>
<Tracks><AudioTrack Id="4"><FileRef Path="/private/song.wav"/><Clip Start="122"/></AudioTrack></Tracks>
<MainTrack>
<DeviceChain><Mixer><Tempo><Manual Value="120"/><AutomationTarget Id="2"/></Tempo></Mixer></DeviceChain>
<AutomationEnvelopes><Envelopes><AutomationEnvelope><EnvelopeTarget><PointeeId Value="2"/></EnvelopeTarget>
<Automation><Events><FloatEvent Value="120" Time="-1"/></Events></Automation></AutomationEnvelope>
</Envelopes></AutomationEnvelopes></MainTrack>
<Locators><Locators>${markers}</Locators></Locators>
<Transport><Loop Value="false"/></Transport>
</LiveSet></Ableton>`;
const compare = (xml: string) => checkReturn(show, 'als', zip(set()), zip(xml));

it('matches locators by ID despite reordering and ignores attribute order and indentation', () => {
  const copy = set(marker(5) + marker(7))
    .replace('Value="7"', 'Value="7.0"')
    .replace('Value="120" Time="-1"', 'Time="-1" Value="120"')
    .replaceAll('\n', '');
  expect(compare(copy).issues).toEqual([]);
  expect(compare(copy.replace('Value="5"', 'Value="10"')).issues).toEqual(['Locator 5 · [5,2.5] → [10,5]']);
  expect(compare(set(marker(2))).issues).toEqual(
    expect.arrayContaining(['Locator 7 · missing', 'Locator 2 · added']),
  );
});

it('surfaces collateral edits and tempo changes without exporting user text', () => {
  const revised = set()
    .replace('private7', 'artist')
    .replace('client', 'manager')
    .replace('/private/song.wav', 'C:/session/tour.wav')
    .replace('false', 'true')
    .replaceAll('"120"', '"125"');
  const result = compare(revised);
  for (const key of [
    'Locator 7 name',
    'Locator 7 metadata',
    'Track 1',
    'Main track and automation',
    'Remaining Live Set XML',
  ]) {
    expect(result.issues).toContain('Settings / ' + key + ' · changed');
  }
  expect(result.issues).toContain('Arrangement tempo (BPM) · 120 → 125');
  expect(JSON.stringify(result)).not.toMatch(/private|client|artist|manager|session|song.wav|tour.wav/);
  expect(compare(set().replace('Start="122"', 'Start="120"')).issues).toEqual([
    'Settings / Track 1 · changed',
  ]);
});

it('checks the first handoff from an empty arrangement and rejects malformed returns', () => {
  const empty = zip(set(''));
  const report = checkReturn(show, 'als', empty, saveAbleton(show, empty));
  expect(report.returned).toBe(1 + show.cues.length);
  expect(report.issues.every((s) => s.includes('Locator ') && s.endsWith('added'))).toBe(true);
  expect(() => compare(set(marker(2) + marker(2)))).toThrow(/duplicate/);
  expect(() => compare(set('<Unknown/>'))).toThrow(/locator/);
  expect(() => compare(set().replace('<Tracks>', '<Tracks/><Tracks>'))).toThrow(/track list/);
});
