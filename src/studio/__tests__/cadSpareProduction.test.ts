import { expect, it } from 'vitest';
import { adaptationPlan } from '../cadAdapt';
import { activeFixtureIds, prepareProduction, virtualReplacements } from '../cadProduction';
import { spareId, suggestSpare, withSpare } from '../cadSpare';
import { equipmentRequest } from '../cadSpareRequest';
import { crewSheet } from '../cadCrewSheet';
import { factory } from '../patchCommands';
import { applyPersonality } from '../personalities';
import { createShow, fixture, makeLayer } from '../presets';

const wash = 'rogue-r2x-wash-15';
function rehearsal() {
  const show = createShow('blank');
  show.fixtures = ['a', 'b', 'c'].map((id, i) =>
    applyPersonality(
      fixture('moving_head', 'truss', 0.1 + i * 0.3, 0.3, 0.5, {
        id,
        name: id,
        dmxChannel: i * 65 + 1,
      }),
      factory.find((p) => p.catalog === (i === 2 ? wash : 'rivale-65'))!,
      i !== 1,
    ),
  );
  show.cues[0].layers = [makeLayer({ target: 'truss' })];
  show.cues[0].tracking = {
    a: { fixedGobo: { kind: 'move', value: 'rivale-65:2', protected: true, owner: 'operator' } },
  };
  const choices = new Map([['a', wash]]);
  const spare = suggestSpare(show, 'a', choices);
  const { groups } = adaptationPlan(withSpare(show, 'a', spare, choices), 'a', wash, choices, spare);
  const plans = new Map([
    [
      'a',
      {
        key: wash,
        spare,
        acknowledged: groups.map((g) => g.key),
        routes: [{ first: 1, attribute: 'fixedGobo', to: spareId('a') }],
      },
    ],
  ]);
  return { show, choices, plans, spare };
}
it('explains excluded receivers and rehearses only the new head alongside active units during a rescore', () => {
  const { show, choices, plans } = rehearsal();
  expect(adaptationPlan(show, 'a', wash, choices).needs[0]).toMatchObject({
    targets: [],
    blocked: { muted: 1, incompatible: 1, staged: 0, claimed: 0, linked: 0 },
  });
  const before = structuredClone(show);
  const review = prepareProduction(show, choices, 'prism', undefined, undefined, undefined, plans);
  expect(review.planned).toEqual(new Set([spareId('a')]));
  const audition = virtualReplacements(
    activeFixtureIds(show),
    review.show,
    review.auditionIds,
    review.planned,
  );
  expect(audition.fixtures.map((f) => f.enabled)).toEqual([true, false, true, true]);
  expect(review.show.fixtures.map((f) => f.enabled)).toEqual([false, false, true, false]);
  expect(review.show.cues[0].tracking?.[spareId('a')].fixedGobo).toMatchObject({
    owner: 'operator',
    protected: true,
    value: 'rivale-65:2',
  });
  expect(show).toEqual(before);
});
it('exports a scoped crew sheet with printable cue numbers and no embedded show or active content', () => {
  const { show, choices, plans, spare } = rehearsal();
  show.cues[0].callNumber = 1.5;
  const review = prepareProduction(show, choices, '', undefined, undefined, undefined, plans);
  const report = equipmentRequest(show, review.equipment, choices, plans);
  expect(report.requests[0].passages[0]).toMatchObject({
    attribute: 'fixedGobo',
    firstLabel: '1.5',
    protected: true,
    selectorChannel: spare.start + 34,
  });
  expect(report.requests[0].receiver.end).toBe(spare.start + 64);
  expect(JSON.stringify(report)).not.toContain('layers');
  report.requests[0].receiver.name = '<img src="untrusted">';
  const text = crewSheet('</title><script>bad()</script>', report);
  expect(text).toContain('Cue 1.5');
  expect(text).toContain('&lt;img');
  expect(text).not.toMatch(/<(script|img|iframe|object)\b/i);
  review.equipment.fixtures.at(-1)!.enabled = true;
  expect(() => equipmentRequest(show, review.equipment, choices, plans)).toThrow(/prepare/i);
});
