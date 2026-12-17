import { expect, it } from 'vitest';
import { adaptationPlan, adaptedReplacements, type CadAdaptation } from '../cadAdapt';
import { activeBeamTransfers } from '../cadAimHold';
import { channelInputs, cadChannelSource } from '../cadChannelSource';
import { cadModeImpact } from '../cadModeImpact';
import { cadReplacements } from '../cadReplacements';
import { applyCadRoutes, cadRouteNeeds } from '../cadRoute';
import { validateShow } from '../model';
import { factory } from '../patchCommands';
import { applyPersonality } from '../personalities';
import { createShow, fixture } from '../presets';
import { emptyDesk, stepValue } from '../recipeDesk';
import { defaultSpread } from '../selectionGrid';
import { apertureTransferIssue, selectorChannel } from '../transferHistory';

const source = 'rivale-65';
const coarse = 'rivale-42';
const four = 'vl3600-54';
const extended = 'lucius-68';
const wash = 'rogue-r2x-wash-15';
const mode = (name: string) => factory.find(p => p.catalog === name)!;
const lock = { kind: 'move', owner: 'operator', protected: true } as const;

function rig() {
  const show = createShow('blank');
  show.fixtures = [source, coarse, four, extended, wash].map((id, i) =>
    applyPersonality(
      fixture('moving_head', 'truss', 0.1 + 0.15 * i, 0.2, 0.35, { id, name: id, dmxChannel: 1 + 80 * i }),
      mode(id),
      true,
    ),
  );
  show.cues[0].tracking = {
    [source]: { iris: { ...lock, value: 0.78 }, frost: { ...lock, value: 0.46 } },
  };
  show.cues[2].tracking = {
    [source]: { iris: { ...lock, value: null }, frost: { ...lock, value: null } },
  };
  const choices = new Map([[source, wash]]);
  const { groups, needs } = adaptationPlan(validateShow(show), source, wash, choices);
  const intent: CadAdaptation = {
    key: wash,
    routes: needs.map(({ first, attribute }) => ({ first, attribute, to: extended })),
    acknowledged: groups.map(g => g.key),
  };
  return { show, choices, plans: new Map([[source, intent]]), intent, needs };
}

it('carries both aperture lanes, traces coarse/fine slots and separates the requested and fitted targets', () => {
  const { show, choices, plans, needs } = rig();
  expect(needs).toMatchObject([
    { attribute: 'iris', first: 1, last: 2, targets: [extended] },
    { attribute: 'frost', first: 1, last: 2, targets: [coarse, extended] },
  ]);
  const staged = adaptedReplacements(show, choices, plans);
  expect(activeBeamTransfers(staged, plans, 1)).toEqual([
    { source, to: extended, attributes: ['iris', 'frost'] },
  ]);
  expect(activeBeamTransfers(staged, plans, 2)).toEqual([]);
  expect(staged.cues[2].tracking![extended].iris).toMatchObject({ ...lock, value: null });
  expect(staged.cues[2].tracking![extended].frost).toMatchObject({ ...lock, value: null });
  const input = (slot: number) => cadChannelSource(staged, { index: 1 }, 3, slot);
  expect(input(38)).toEqual(input(39));
  expect(input(38)[1].lines).toEqual(expect.arrayContaining([
    expect.stringMatching(/78%.*Operator.*Protected/),
    expect.stringMatching(/78\.0004%.*16-bit word 10813/),
    expect.stringMatching(/U1\.037.*U1\.279/),
    expect.stringMatching(/Next instruction.*Cue 3.*Iris/),
  ]));
  expect(input(40)[1].lines).toEqual(expect.arrayContaining([
    expect.stringMatching(/46%.*Operator.*Protected/),
    expect.stringMatching(/50%.*Byte 128/),
    expect.stringMatching(/U1\.045.*U1\.281/),
  ]));
  expect(channelInputs(show.fixtures[1], 25).attrs).toEqual(['iris']);
  expect(channelInputs(show.fixtures[1], 30).attrs).toEqual(['frost']);
  expect(selectorChannel(show.fixtures[4], 'iris')).toBeUndefined();
  const received = validateShow(JSON.parse(JSON.stringify(staged)));
  expect(received.cues[0].tracking).toEqual(staged.cues[0].tracking);
});

it('checks stationary precision and fitted stops for direct mode changes, routes and archived history', () => {
  const { show, plans, choices, intent } = rig();
  expect(apertureTransferIssue(mode(source), mode(coarse), 'iris', 1)).toMatch(/precision/i);
  expect(apertureTransferIssue(mode(source), mode(four), 'frost', null)).toMatch(/precision/i);
  expect(apertureTransferIssue(mode(four), mode(source), 'frost', 1 / 3)).toMatch(/stop/i);
  expect(apertureTransferIssue(mode(coarse), mode(source), 'iris', 0.53)).toMatch(/stop/i);
  expect(apertureTransferIssue(mode(coarse), mode(source), 'iris', 0.5)).toBeUndefined();
  expect(apertureTransferIssue(mode(source), mode(extended), 'iris', 0.78)).toBeUndefined();
  expect(apertureTransferIssue(mode(source), mode(wash), 'frost', 0.1)).toMatch(/verified/i);
  expect(() => cadReplacements(show, new Map([[source, coarse]]))).toThrow(/precision/i);
  const impact = cadModeImpact(show, source, coarse, new Map())!;
  expect(impact.rows.some(r => r.kind === 'Tracking' && r.attribute === 'iris' && r.status === 'blocked')).toBe(true);
  const next = adaptedReplacements(show, choices, plans);
  const transfer = next.cues[0].tracking![extended].iris!.transfers![0];
  transfer.to.channel!++;
  expect(() => validateShow(next)).toThrow(/transfer history/i);
  transfer.to.mode = coarse;
  transfer.to.channel = transfer.to.start + 25;
  expect(() => validateShow(next)).toThrow(/transfer history/i);
  intent.routes[0].to = coarse;
  const before = structuredClone(show);
  expect(() => adaptedReplacements(show, choices, plans)).toThrow();
  expect(show).toEqual(before);
});

it('protects per-lane marks, timing, recipes and held claims without reserving unrelated optics', () => {
  const { show, intent } = rig();
  const next = applyPersonality(show.fixtures[0], mode(wash));
  const excluded = new Set([source]);
  const needs = () => cadRouteNeeds(show, source, next, excluded);
  const cue = show.cues[1];
  cue.marks = { [extended]: { mode: 'late', lanes: ['iris'], delay: 0, settle: 0, duration: 1 } };
  expect(needs()[0].targets).toEqual([]);
  expect(needs()[1].targets).toContain(extended);
  delete cue.marks;
  cue.transition = { individual: { [extended]: { frost: { start: 0, end: 1, ease: 'linear' } } } };
  expect(needs()[0].targets).toContain(extended);
  expect(needs()[1].targets).toEqual([coarse]);
  delete cue.transition;
  const desk = show.desk = emptyDesk();
  desk.groups = [{ n: 1, name: 'Rig', points: [{ id: extended, x: 0, y: 0, z: 0 }] }];
  desk.presets = [{ n: 1, name: 'Stop', scope: 'universal', attr: 'iris', bpm: 0, master: 0, steps: [stepValue(0.6)] }];
  cue.recipes = [{ group: 1, preset: 1, part: 0, spread: defaultSpread, timed: false }];
  expect(needs()[0].targets).toEqual([]);
  expect(cadChannelSource(show, { index: 1 }, 3, 39)[0].label).toMatch(/Preset 1/);
  expect(cadChannelSource(show, { index: 1 }, 3, 40)[0].label).not.toMatch(/Preset 1/);
  delete cue.recipes;
  cue.tracking = { [extended]: { iris: { ...lock, value: 0.6 } } };
  expect(needs()[0].targets).toEqual([]);
  expect(() => applyCadRoutes(show, source, next, excluded, intent.routes)).toThrow();
  expect(show.cues[0].tracking![source].iris?.value).toBe(0.78);
});
