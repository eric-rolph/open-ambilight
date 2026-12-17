import { expect, it } from 'vitest';
import { createShow, fixture } from '../presets';
import type { CadRouteNeed } from '../cadRoute';
import { fillRoutes, routeBrief, routeDistance, transferPrompt } from '../routeDirector';

function example() {
  const show = createShow('blank');
  show.fixtures = Array.from({ length: 10 }, (_, i) =>
    fixture('moving_head', 'truss', i / 10, 0.3, 0.5, { id: 'private-' + i, name: 'Private lamp ' + i }),
  );
  show.cues[0].name = 'Private cue';
  show.cues[0].callNumber = 0.125;
  const targets = show.fixtures.slice(1).map((f) => f.id);
  const one: CadRouteNeed = {
    first: 1,
    last: 1,
    attribute: 'fixedGobo',
    label: 'Private',
    detail: 'Private',
    protected: true,
    targets,
  };
  const needs = [one, { ...one, first: 2, last: 2 }, { ...one, attribute: 'blade1a' }];
  const source = show.fixtures[0];
  return { show, source, one, needs, targets };
}
it('shares only positions, labels and cue levels with manual destinations held out of the response', () => {
  const { show, source, needs, targets } = example();
  const before = JSON.stringify(show);
  const plan = routeBrief(show, source, needs, [targets[1], '', ''], 'Try #10 for the blade.');
  const prompt = transferPrompt(plan.data);
  expect(prompt).not.toMatch(/private|truss|dmxUniverse|tracking|protected/i);
  expect(plan.data.source).toBe('cue levels');
  expect(plan.data.passages[0]).toMatchObject({ fixed: true, fixtures: [3], spans: [{ start: 0.125 }] });
  expect(plan.data.passages[1].fixtures).toEqual([2, 3, 4, 5, 6, 7, 10]);
  expect(plan.read({ r2: 2, r3: 10 })).toEqual([targets[1], targets[0], targets[8]]);
  for (const invalid of [
    null,
    true,
    {},
    [2, 3],
    { r1: 2, r2: 2, r3: 10 },
    { r2: 8, r3: 2 },
    { r2: 2, r3: '10' },
    { r2: 3, r3: 10, enabled: true },
  ])
    expect(() => plan.read(invalid)).toThrow(/No choices changed/);
  expect(JSON.stringify(show)).toBe(before);
  expect(routeDistance(show, source, show.fixtures[1])).toBe((show.venue.width * 0.1).toFixed(2) + ' m');
});
it('applies one choice across competing playbacks and filters incompatible receivers', () => {
  const { show, one, source, targets } = example();
  const [a, b, c] = targets;
  const linked = { ...one, shared: true as const };
  const needs = [linked, { ...linked, playback: 7, targets: [b, c] }, { ...one, attribute: 'prism1' }];
  expect(fillRoutes(needs, ['', '', ''])).toEqual([b, b, a]);
  expect(fillRoutes(needs, ['', c, ''])).toEqual([c, c, a]);
  expect(() => fillRoutes(needs, [b, c, ''])).toThrow(/one fixture/);
  expect(() => fillRoutes(needs, [a, '', ''])).toThrow(/compatible/);
  const plan = routeBrief(show, source, needs, ['', '', ''], 'Use the nearest available fixtures');
  expect(plan.data.passages).toHaveLength(2);
  expect(plan.data.passages[0].spans[1]).toEqual({ playback: 7, start: 1, end: 1 });
  expect(() => plan.read({ r1: 2, r2: 3 })).toThrow();
  expect(plan.read({ r1: 4, r2: 2 })).toEqual([c, c, a]);
});
it('alternates repeated controls without moving pins or sending blocked requests', () => {
  const { show, source, needs, one, targets } = example();
  const [a, b, c] = targets;
  expect(fillRoutes(needs, ['', '', ''], true)).toEqual([a, b, a]);
  expect(fillRoutes(needs, [c, '', b], true)).toEqual([c, a, b]);
  expect(() => routeBrief(show, source, needs, [a, b, c], 'Any')).toThrow(/destination/);
  expect(() => routeBrief(show, source, needs, ['', '', ''], ' ')).toThrow(/direction/);
  expect(() => routeBrief(show, source, [{ ...one, targets: [] }], [''], 'Try')).toThrow(/compatible/);
});
