import { it, expect } from 'vitest';
import { productionNightfall } from '../nightfallRig';
import { planningDeck, callFor, withCalls } from '../resolume';
import { videoCallsCsv, reviewVideoCalls } from '../exchange';
import { inspectExchange } from '../fileExchange';

const s = productionNightfall(false, 'redrocks');
const file = planningDeck(s);
const deck = file.decks[0];
const call = callFor(file, deck, deck.columns[1], new Map());
const edited = withCalls(
  s,
  s.cues.map((_, i) =>
    i % 2
      ? undefined
      : { ...call, label: '=SUM(1,2) "blue"', deck: "'Stage", compositionId: '9876543210123456789' },
  ),
);
const csv = videoCallsCsv(edited);
it('rehearses a reordered full call sheet, preserves long identifiers, and can return to holds', async () => {
  const [head, ...rest] = csv.trimEnd().split('\r\n');
  const f = new File(['\ufeff' + [head, ...rest.reverse()].join('\n')], 'direction.csv');
  const check = await inspectExchange(s, f);
  if (typeof check === 'string' || !check.compare) throw Error('No review');
  const change = check.compare();
  expect(change.changed).toBe(16);
  expect(change.show).toEqual(edited);
  expect(reviewVideoCalls(change.show, csv).changed).toBe(0);
  expect(reviewVideoCalls(edited, videoCallsCsv(s)).show).toEqual(s);
});
it.each([
  csv.replace('First light', 'Spotlight'),
  csv.replace(',0,"Take"', ',0.01,"Take"'),
  csv.replace('1,"First light"', '2,"First light"'),
  csv.replace('"Take"', '"Hold"'),
  csv.replace('9876543210123456789', '9.876543E+18'),
  csv.replace(',2,"', ',0,"'),
  csv.split('\r\n').slice(0, -2).join('\r\n'),
])('rejects mismatches and partial calls %#', (value) => {
  expect(() => reviewVideoCalls(s, value)).toThrow();
});
