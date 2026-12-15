import { it, expect } from 'vitest';
import { productionNightfall } from '../nightfallRig';
import { createShow } from '../presets';
import { reviewXlights, saveXlights, scanXlights } from '../xlightsExchange';
const encode = (s: string) => new TextEncoder().encode(s);
const model =
  '<Element type="model" name="Roof"><EffectLayer><Effect ref="0" name="Bars" startTime="0" endTime="4000" palette="0"/></EffectLayer></Element>';
const vendor = '<!-- <ElementEffects> --><EffectDB><Effect><![CDATA[red & blue,3]]></Effect></EffectDB>';
function timing(name: string, start = 0, tail = 3200) {
  return (
    '<Element type="timing" name="' +
    name +
    '"><EffectLayer><Effect startTime="' +
    start +
    '" endTime="1200"/><Effect startTime="' +
    tail +
    '" endTime="5400"/></EffectLayer></Element>'
  );
}
function xml(data = timing('Beats'), span = 300) {
  return (
    '\uFEFF<?xml version="1.0" encoding="UTF-8"?>\r\n<xsequence FixedPointTiming="1"><head><sequenceTiming>25 ms</sequenceTiming><sequenceDuration>' +
    span +
    '</sequenceDuration></head>\r\n' +
    vendor +
    '<DisplayElements><Element type="timing" name="Beats"/></DisplayElements>\r\n<ElementEffects>' +
    data +
    model +
    '</ElementEffects></xsequence>'
  );
}
function pair() {
  const s = createShow('theatre');
  s.cues = s.cues.slice(0, 2);
  return s;
}
it('quantizes Nightfall to the original xLights frame grid and leaves all original tracks intact', () => {
  const s = productionNightfall(false, 'redrocks');
  s.cues[2].name = 'B "red" & <blue> 🎵';
  const saved = saveXlights(s, encode(xml()));
  expect(scanXlights(saved)).toEqual([
    { name: 'Open Ambilight cues', count: 32 },
    { name: 'Beats', count: 2 },
  ]);
  const text = new TextDecoder('utf-8', { ignoreBOM: true }).decode(saved);
  expect(text.startsWith('\uFEFF<?xml')).toBeTruthy();
  expect(text).toContain(vendor);
  expect(text).toContain(timing('Beats') + model);
  expect(text).toContain('B &quot;red&quot; &amp; &lt;blue&gt; 🎵');
  const r = reviewXlights(s, saved, 'Open Ambilight cues');
  expect(r.rows).toBe(32);
  expect(r.changed).toBe(31);
  expect(r.show.fixtures).toBe(s.fixtures);
  expect(r.show.effects).toBe(s.effects);
  for (const [i, c] of r.show.cues.entries()) {
    expect(Math.abs(c.time - s.cues[i].time)).toBeLessThanOrEqual(0.0125);
    expect(c.layers).toBe(s.cues[i].layers);
  }
  expect(reviewXlights(r.show, saved, 'Open Ambilight cues').changed).toBe(0);
  expect(scanXlights(saveXlights(s, saved))[0].name).toBe('Open Ambilight cues 2');
});
it('preserves data in selected, unselected and multi-layer tracks and uses only starts', () => {
  const special = timing('Lyrics').replace('</Element>', '<EffectLayer/></Element>');
  const b = encode(xml(special + timing('A') + timing('B', 0, 2900)));
  const s = pair();
  expect(scanXlights(b).map((v) => v.name)).toEqual(['A', 'B']);
  expect(reviewXlights(s, b, 'A').show.cues[1].time).toBe(3.2);
  expect(reviewXlights(s, b, 'B').show.cues[1].time).toBe(2.9);
  expect(() => reviewXlights(s, b, 'Lyrics')).toThrow(/single-layer/);
  expect(new TextDecoder().decode(saveXlights(s, b))).toContain(special);
});
it('expands self-closing empty tracks and refuses to sacrifice an existing cue to the frame clock', () => {
  const b = encode(
    xml('')
      .replace('<ElementEffects>' + model + '</ElementEffects>', '<ElementEffects/>')
      .replace(/<DisplayElements>.*?<\/DisplayElements>/, '<DisplayElements/>'),
  );
  const s = pair();
  expect(scanXlights(saveXlights(s, b))).toHaveLength(1);
  expect(() => saveXlights(s, encode(xml('', 1)))).toThrow(/at least as long/);
  s.cues[1].time = 0.001;
  expect(() => saveXlights(s, b)).toThrow(/collapse/);
});
it.each([
  [timing('T', 2), /zero/],
  [timing('T', 0, 200), /increasing/],
  [timing('T', 0, 400000), /inside/],
  [timing('T').replace('3200', 'NaN'), /milliseconds/],
  [timing('T').replace(/<Effect startTime="0".*?\/>/, ''), /each cue/],
  [timing('T') + timing('T'), /uniquely/],
] as const)('rejects incompatible timing track %# without altering cue data', (data, error) => {
  const s = pair(),
    previous = JSON.stringify(s.cues);
  expect(() => reviewXlights(s, encode(xml(data)), 'T')).toThrow(error);
  expect(JSON.stringify(s.cues)).toBe(previous);
});
it('rejects arbitrary XML and unsupported encodings', () => {
  expect(() => scanXlights(encode(xml().replace('UTF-8', 'UTF-16')))).toThrow(/UTF-8/);
  expect(() => scanXlights(encode(xml().replace('<xsequence', '<!DOCTYPE xsequence><xsequence')))).toThrow(
    /DTD/,
  );
  expect(() => scanXlights(encode('<foo/>'))).toThrow(/fixed-point/);
});
