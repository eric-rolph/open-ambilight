import { it, expect } from 'vitest';
import { gunzipSync, gzipSync, strFromU8, strToU8 } from 'fflate';
import { scanAbleton, reviewAbleton, saveAbleton } from '../abletonExchange';
import { productionNightfall } from '../nightfallRig';

const gzip = (s: string) => gzipSync(strToU8(s), { mtime: 0 });
const xml = (data: Uint8Array) => strFromU8(gunzipSync(data));
const locator = (id: number, name: string, beat: number) =>
  '<Locator Id="' +
  id +
  '"><Time Value="' +
  beat +
  '" /><Name Value="' +
  name +
  '"/><Annotation Value="Preserve"/></Locator>';
const template = (markers = '') =>
  [
    '<?xml version="1.0"?><Ableton MinorVersion="12.0_1"><LiveSet>',
    '<MainTrack><DeviceChain><Mixer><Tempo><Manual Value="120"/><AutomationTarget Id="5"/></Tempo></Mixer></DeviceChain>',
    '<AutomationEnvelopes><Envelopes><AutomationEnvelope Id="1"><EnvelopeTarget><PointeeId Value="5" /></EnvelopeTarget>',
    '<Automation><Events><FloatEvent Time="-63072000" Value="120"/></Events></Automation>',
    '</AutomationEnvelope></Envelopes></AutomationEnvelopes></MainTrack>',
    '<Locators>' + (markers ? '<Locators>' + markers + '</Locators>' : '<Locators />') + '</Locators>',
    '<Tracks><AudioTrack><Note Value="☂"/><Time Value="0" /></AudioTrack></Tracks>',
    '</LiveSet></Ableton>',
  ].join('\r\n');
it('adds all Nightfall cues to an empty set and restores each timing without altering unrelated XML', () => {
  const show = productionNightfall(false, 'redrocks');
  show.cues[2].name = 'A < B & "C"';
  const bytes = gzip(template());
  expect(scanAbleton(bytes).count).toBe(0);
  const saved = saveAbleton(show, bytes);
  expect(xml(saved)).toContain('A &lt; B &amp; &quot;C&quot;');
  expect(scanAbleton(saved).count).toBe(32);
  expect(saveAbleton(show, saved)).toEqual(saved);
  const shifted = { ...show, cues: show.cues.map((c) => ({ ...c, time: c.time * 0.95 })) };
  const imported = reviewAbleton(shifted, saved);
  expect(imported.changed).toBe(31);
  expect(imported.show.effects).toBe(show.effects);
  expect(imported.show.fixtures).toBe(show.fixtures);
  imported.show.cues.forEach((c, i) => expect(c.time).toBeCloseTo(show.cues[i].time, 9));
  const revised = saveAbleton(shifted, saved);
  expect(xml(revised).replace(/<Time Value="[^"]+" \/>/g, '')).toEqual(
    xml(saved).replace(/<Time Value="[^"]+" \/>/g, ''),
  );
});
it('matches exact unique names, preserves IDs and annotations and leaves unrelated locators intact', () => {
  const show = productionNightfall(false, 'redrocks');
  const independent = locator(7, 'Other', 215.384);
  const bytes = gzip(template(independent + locator(4, show.cues[1].name, 16)));
  const result = reviewAbleton(show, bytes);
  expect(result.rows).toBe(1);
  expect(result.show.cues[1].time).toBe(8);
  const out = saveAbleton(show, bytes);
  expect(xml(out)).toContain(independent);
  expect(xml(out)).toContain(locator(4, show.cues[1].name, show.cues[1].time * 2));
  expect(scanAbleton(out).count).toBe(33);
});
it('stops unsupported automation, tempo mismatch, stale IDs, collisions and invalid cue order', () => {
  const show = productionNightfall(false, 'redrocks');
  for (const source of [
    template().replace('</Events>', '<FloatEvent Time="1" Value="121"/></Events>'),
    template().replace('Manual Value="120"', 'Manual Value="160"'),
    template().replace('<Tracks>', '<Tracks><IsSongTempoMaster Value="true"/>'),
    template().replace('<Ableton', '<!DOCTYPE Ableton><Ableton'),
    template(locator(1, 'x', 2) + locator(1, 'y', 3)),
  ])
    expect(() => scanAbleton(gzip(source))).toThrow();
  expect(() => saveAbleton(show, gzip(template(locator(1, 'Other', 0))))).toThrow(/unrelated/);
  for (const entries of [
    locator(1, '[OA 0]', 1),
    locator(1, '[OA 1]', 4),
    locator(1, '[OA 2]', 500),
    locator(1, '[OA 2]', 4) + locator(2, '[OA 2]', 5),
  ])
    expect(() => reviewAbleton(show, gzip(template(entries)))).toThrow();
});
it('validates gzip integrity, member count and expansion bounds', () => {
  const good = gzip(template());
  for (const n of [good.length - 8, good.length - 4, good.length - 1]) {
    const copy = good.slice();
    copy[n] ^= 127;
    expect(() => scanAbleton(copy)).toThrow();
  }
  expect(() => scanAbleton(new Uint8Array([...good, ...good]))).toThrow();
  expect(() => scanAbleton(good.subarray(1))).toThrow();
});
