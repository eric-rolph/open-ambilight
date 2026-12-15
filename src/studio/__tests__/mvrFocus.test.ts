import { expect, it, describe } from 'vitest';
import { strFromU8, strToU8, unzipSync, zipSync } from 'fflate';
import { exportMvr, importMvrForStudio, stableUuid } from '../mvr';
import { compareMvr } from '../mvrCompare';
import { exportPortablePlot } from '../portablePlot';
import { fixture } from '../presets';
const a = stableUuid('A'),
  b = stableUuid('B');
const venue = { width: 20, depth: 10, height: 8 };
const file = 'GeneralSceneDescription.xml';
const base = exportPortablePlot(
  [0, 1, 2].map((i) => fixture('spot', 'truss', 0.5, 0.5, 0.5, { id: 'h' + i, dmxChannel: 10 * i + 1 })),
  venue,
);
function source(ids = [a, a, b], x = 100, second = b) {
  const files = unzipSync(base);
  const xml = strFromU8(files[file])
    .replaceAll('<FixtureID>', () => '<Focus>' + ids.shift() + '</Focus><FixtureID>')
    .replace(
      '</ChildList>',
      `<GroupObject uuid="${stableUuid('group')}"><Matrix>{0,1,0}{-1,0,0}{0,0,1}{1000,500,0}</Matrix><ChildList><FocusPoint uuid="${a}" name="Bridge &amp; stairs"><Matrix>{1,0,0}{0,1,0}{0,0,1}{${x},0,50}</Matrix></FocusPoint><FocusPoint uuid="${second}" name="Bridge &amp; stairs"/></ChildList></GroupObject></ChildList>`,
    );
  return zipSync({ ...files,[file]: strToU8(xml) });
}
describe('MVR focus references', () => {
  it('keeps shared and equally named targets distinct, including nested poses', () => {
    const { fixtures } = importMvrForStudio(source(), venue);
    expect(fixtures[0].mvr?.focusPoint?.world).toEqual([0, 1, 0, -1, 0, 0, 0, 0, 1, 1000, 600, 50]);
    for (const bytes of [exportMvr(fixtures, venue), exportPortablePlot(fixtures, venue, [])]) {
      const xml = strFromU8(unzipSync(bytes)[file]);
      expect(xml.match(/<FocusPoint /g)).toHaveLength(2);
      const again = importMvrForStudio(bytes, venue);
      expect(again.fixtures.map((f) => f.mvr?.focusPoint)).toEqual(fixtures.map((f) => f.mvr?.focusPoint));
      expect(again.fixtures.map((f) => f.focus)).toEqual(Array(3).fill('Bridge & stairs'));
    }
    fixtures[0].mvr!.focusPoint!.world[11]++;
    expect(() => exportMvr(fixtures, venue)).toThrow(/Conflicting/);
  });
  it('reports changed assignments separately from movement', () => {
    const rig = importMvrForStudio(source(), venue);
    expect(compareMvr(rig, source()).totals.changed).toBe(0);
    expect(compareMvr(rig, source([a, b, b], 101)).rows.map((r) => r.changes)).toEqual([
      ['Focus position'],
      ['Focus assignment'],
      [],
    ]);
  });
  it('rejects ambiguous and invalid target identities', () => {
    for (const data of [
      source(undefined, 100, a.toUpperCase()),
      source(undefined, 100, '00000000-0000-0000-0000-000000000000'),
      source([a + '</Focus><Focus>' + b, a, b]),
    ])
      expect(() => importMvrForStudio(data, venue)).toThrow();
  });
});
