import { expect, it } from 'vitest';
import {
  adaptationPlan,
  adaptationPreview,
  adaptedReplacements,
  spareIds,
  type CadAdaptation,
} from '../cadAdapt';
import { assertSpare, spareId, suggestSpare, withSpare, type CadSpare } from '../cadSpare';
import { fixturePoint } from '../hanging';
import { validateShow, type Show } from '../model';
import { buildPatch } from '../patch';
import { factory } from '../patchCommands';
import { applyPersonality } from '../personalities';
import { createShow, fixture, makeLayer } from '../presets';

const wash = 'rogue-r2x-wash-15';
const wheel = { owner: 'operator', kind: 'move', value: 'rivale-65:2', protected: true } as const;
const profile = (key: string) => factory.find((p) => p.catalog === key)!;
const id = spareId('a');
function rig() {
  const show = createShow('blank');
  show.venue = { width: 20, height: 10, depth: 8 };
  show.fixtures = [
    applyPersonality(
      fixture('moving_head', 'truss', 0.2, 0.3, 0.5, { id: 'a', name: 'Profile' }),
      profile('rivale-65'),
      true,
    ),
  ];
  show.cues[0].layers = [makeLayer({ target: 'truss', iris: 0.51, frost: 0.24, focusDistance: 0.44 })];
  show.cues[0].tracking = { a: { fixedGobo: wheel } };
  return { show: validateShow(show), choices: new Map([['a', wash]]) };
}
function transfer(
  show: Show,
  source: string,
  choices: Map<string, string>,
  spare = suggestSpare(show, source, choices),
): CadAdaptation {
  const draft = withSpare(show, source, spare, choices);
  const { groups, needs } = adaptationPlan(draft, source, wash, choices, spare);
  expect(groups.some((g) => g.key === 'spare')).toBe(true);
  expect(needs[0].targets).toContain(spareId(source));
  return {
    key: wash,
    spare,
    acknowledged: groups.map((g) => g.key),
    routes: [{ first: 1, attribute: 'fixedGobo', to: spareId(source) }],
  };
}
it('rescues a protected passage with no available receiver, records the handoff and returns both heads muted', () => {
  const { show, choices } = rig();
  const before = structuredClone(show);
  expect(adaptationPlan(show, 'a', wash, choices).needs[0].targets).toEqual([]);
  const plan = transfer(show, 'a', choices);
  expect(plan.spare).toEqual({ universe: 1, start: 66, x: 5, height: 7, depth: 4 });
  const decisions = new Map([['a', plan]]);
  expect(spareIds(decisions)).toEqual(new Set([id]));
  const result = adaptedReplacements(show, choices, decisions);
  expect(result.fixtures.map((f) => f.enabled)).toEqual([false, false]);
  expect(result.fixtures.map((f) => f.personality?.catalog)).toEqual([wash, 'rivale-65']);
  expect(buildPatch(result.fixtures).valid).toBe(true);
  expect(result.cues[0].tracking).toEqual({
    [id]: {
      fixedGobo: {
        ...wheel,
        transfers: [
          expect.objectContaining({
            from: expect.objectContaining({ id: 'a' }),
            to: expect.objectContaining({ id }),
          }),
        ],
      },
    },
  });
  expect(result.cues[0].layers).toEqual(before.cues[0].layers);
  expect(adaptedReplacements(show, choices, decisions)).toEqual(result);
  expect(show).toEqual(before);
});
it('takes only factory settings and group, leaving MVR IDs, wiring, calibration, motion and settings behind', () => {
  const { show, choices } = rig();
  Object.assign(show.fixtures[0], {
    mvr: { sourceId: 'a', fixtureId: 'LD1' },
    outputTarget: 'artnet',
    circuit: 'rig',
    watts: 540,
    cable: 30,
    rotation: 90,
    tilt: 20,
    pan: 5,
    focus: 'singer',
    zoom: 22,
    panRate: 80,
    tiltRate: 110,
    settleSeconds: 0.5,
    accessory: { name: 'Lens', transmission: 0.8 },
    prismFit: { catalog: 'rivale-65', circular: 1, linear: 3, travel: 100, rpm: 12 },
  });
  show.fixtures[0].personality!.channels.find((c) => c.name === 'Color wheel')!.value = 9;
  const before = structuredClone(show);
  const extra = withSpare(
    show,
    'a',
    { universe: 32768, start: 448, x: 5.725, height: 9.375, depth: 4.125 },
    choices,
  ).fixtures.at(-1)!;
  expect(extra).toMatchObject({
    id,
    name: 'Spare · Profile',
    group: 'truss',
    enabled: true,
    cable: 0,
    watts: 0,
    circuit: '',
    focus: '',
    pan: 0,
    tilt: 0,
    rotation: 0,
    outputTarget: 'primary',
    dmxChannel: 448,
    dmxUniverse: 32768,
  });
  expect(extra.personality).toEqual(profile('rivale-65'));
  expect(extra.personality).not.toBe(profile('rivale-65'));
  expect(extra.personality).not.toBe(show.fixtures[0].personality);
  for (const k of ['mvr', 'accessory', 'prismFit', 'panRate', 'tiltRate', 'settleSeconds', 'zoom'])
    expect(extra).not.toHaveProperty(k);
  expect(fixturePoint(extra, show.venue)).toEqual([5.725, 9.375, 4.125]);
  expect(show).toEqual(before);
});
it('reserves full current and proposed footprints even across muted pixels and universe tails', () => {
  const { show, choices } = rig();
  const b = applyPersonality({ ...show.fixtures[0], id: 'b', x: 0.25, dmxChannel: 66 }, profile('rivale-42'));
  show.fixtures.push(b);
  choices.set('b', 'rivale-65');
  expect(suggestSpare(show, 'a', choices)).toMatchObject({ start: 131, universe: 1, x: 3 });
  const extra = { universe: 1, start: 108, x: 8, height: 4, depth: 5 };
  expect(() => withSpare(show, 'a', extra, choices)).toThrow(/overlaps/);
  expect(() => withSpare(show, 'a', { ...extra, start: 16 }, choices)).toThrow(/overlaps/);
  show.fixtures.push(
    fixture('strip', 'truss', 0.8, 0.1, 0.5, { id: 's', dmxChannel: 131, ledCount: 130, enabled: false }),
  );
  // 127 RGB pixels fill slots 131–511, leaving the last three on U2.
  const suggestion = suggestSpare(show, 'a', choices);
  expect(suggestion).toMatchObject({ start: 10, universe: 2 });
  expect(() => withSpare(show, 'a', { ...suggestion, start: 9 }, choices)).toThrow(/overlaps/);
  expect(() => withSpare(show, 'a', suggestion, choices)).not.toThrow();
});
it('rejects invalid plans, including stale IDs, out-of-room positions and overlapping addresses', () => {
  const { show, choices } = rig();
  const before = structuredClone(show);
  const s = suggestSpare(show, 'a', choices);
  for (const input of [
    null,
    [],
    {},
    { ...s, enabled: true },
    { ...s, id: 'a' },
    { ...s, ['__proto__']: null },
    Object.assign(Object.create({ enabled: true }), s),
    Object.defineProperty({ ...s }, 'x', { get: () => 1 }),
    { ...s, x: NaN },
    { ...s, height: Infinity },
    { ...s, depth: -0.001 },
    { ...s, start: 0 },
    { ...s, start: '1' },
    { ...s, start: 1.5 },
    { ...s, universe: 32769 },
    { ...s, universe: 0 },
  ])
    expect(() => assertSpare(input)).toThrow();
  for (const patch of [
    { start: 65 },
    { start: 449 },
    { height: 10.1 },
    { x: 20.1 },
    { depth: 8.1 },
    { x: 4.0001 },
  ])
    expect(() => withSpare(show, 'a', { ...s, ...patch }, choices)).toThrow();
  expect(() => withSpare(show, 'missing', s)).toThrow();
  expect(() => withSpare(show, 'a', s, new Map([['a', 'bad']]))).toThrow();
  const duplicate = withSpare(show, 'a', s, choices);
  expect(() => adaptationPlan(duplicate, 'a', wash, choices, { ...s, x: s.x + 1 })).toThrow(/Refresh/);
  duplicate.fixtures[1].id = id.toUpperCase();
  expect(() => withSpare(duplicate, 'a', { ...s, universe: 5, x: 8 })).toThrow(/ID/);
  expect(show).toEqual(before);
});
it('refuses muted, unknown, edited and multi-cell source modes', () => {
  const { show, choices } = rig();
  const home = show.fixtures[0];
  for (const source of [
    { ...home, enabled: false },
    { ...home, personality: undefined },
    { ...home, personality: { ...home.personality!, name: 'Unexpected' } },
    applyPersonality(home, factory.find((p) => p.cells > 1)!, true),
  ])
    expect(() => suggestSpare({ ...show, fixtures: [source] }, 'a', choices)).toThrow();
});
it('refuses an unused spare, a missing review or an invalid transfer without changing the rig', () => {
  const { show, choices } = rig();
  show.fixtures.push({ ...show.fixtures[0], id: 'b', dmxChannel: 66, x: 0.65 });
  const before = structuredClone(show);
  const plan = transfer(show, 'a', choices);
  const commit = (change: Partial<CadAdaptation>) =>
    adaptedReplacements(show, choices, new Map([['a', { ...plan, ...change }]]));
  expect(() => commit({ acknowledged: plan.acknowledged.filter((key) => key !== 'spare') })).toThrow(
    /Review/,
  );
  expect(() => commit({ routes: [{ ...plan.routes[0], to: 'b' }] })).toThrow(/Assign/);
  expect(() => commit({ routes: [{ ...plan.routes[0], first: 2 }] })).toThrow();
  expect(() => commit({ spare: { ...plan.spare!, enabled: true } as CadSpare })).toThrow();
  expect(show).toEqual(before);
});
it('reserves simultaneous spares against both patches and rejects cross-draft transfers in either order', () => {
  const { show, choices } = rig();
  show.fixtures.push({ ...show.fixtures[0], id: 'b', dmxChannel: 66, x: 0.65 });
  show.cues[0].tracking!.b = { fixedGobo: wheel };
  const before = structuredClone(show);
  const a = transfer(show, 'a', choices);
  const decisions = new Map([['a', a]]);
  const preview = adaptationPreview(show, 'b', choices, decisions);
  choices.set('b', wash);
  const spare = suggestSpare(preview.patch, 'b', choices);
  expect(spare.start).toBe(196);
  const b = transfer(preview.show, 'b', new Map([['b', wash]]), spare);
  decisions.set('b', b);
  const result = adaptedReplacements(show, choices, decisions);
  expect(result.fixtures.map((f) => f.id)).toEqual(['a', 'b', id, spareId('b')]);
  expect(result.fixtures.every((f) => !f.enabled)).toBe(true);
  expect(result.fixtures[3].name).not.toBe(result.fixtures[2].name);
  const entries = [...decisions];
  for (const pair of [entries, [...entries].reverse()]) {
    const plans = new Map(pair);
    const apply = () => adaptedReplacements(show, choices, plans);
    plans.set('b', { ...b, spare: { ...spare, start: a.spare!.start } });
    expect(apply).toThrow(/overlaps/);
    const { spare: _, ...without } = b;
    plans.set('b', {
      ...without,
      routes: [{ ...b.routes[0], to: id }],
      acknowledged: b.acknowledged.filter((x) => x !== 'spare'),
    });
    expect(apply).toThrow(/reserved for its own/);
  }
  expect(show).toEqual(before);
});

it('wraps from the last universe and rejects a full 250,000-pixel show', () => {
  const { show, choices } = rig();
  show.fixtures[0].dmxUniverse = 32768;
  const strip = fixture('strip', 'truss', 0.5, 0.3, 0, {
    id: 'strip',
    dmxChannel: 66,
    dmxUniverse: 32768,
    ledCount: 149,
  });
  show.fixtures.push(strip);
  expect(suggestSpare(show, 'a', choices)).toMatchObject({ universe: 1, start: 1 });
  Object.assign(strip, { dmxUniverse: 1, dmxChannel: 1, ledCount: 249999 });
  expect(() => suggestSpare(show, 'a', choices)).toThrow(/250,000/);
  expect(() =>
    withSpare(show, 'a', { universe: 32768, start: 66, x: 3, height: 7, depth: 4 }, choices),
  ).toThrow(/250,000/);
});
it('protects the released tail of a generic head in another pending factory conversion', () => {
  const { show, choices } = rig();
  show.fixtures.push(fixture('spot', 'truss', 0.5, 0.3, 0, { id: 'spot', dmxChannel: 66 }));
  choices.set('spot', 'strike-array-4-1');
  expect(suggestSpare(show, 'a', choices)).toMatchObject({ universe: 1, start: 69 });
  expect(() => withSpare(show, 'a', { universe: 1, start: 67, x: 3, height: 7, depth: 4 }, choices)).toThrow(
    /overlaps/,
  );
});
