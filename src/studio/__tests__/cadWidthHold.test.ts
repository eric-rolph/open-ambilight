import { expect, it } from 'vitest';
import { adaptationPlan, routedReplacements, type CadAdaptation } from '../cadAdapt';
import {
  aimHoldIssue,
  applyAimHolds,
  assertAimHold,
  assertWidthsKept,
  holdOptics,
  widthHoldIssue,
} from '../cadAimHold';
import { beamRig, beamSpot, deckZoom } from '../cadBeam';
import { prepareProduction, virtualReplacements } from '../cadProduction';
import { makeExecutor } from '../executorDesign';
import { validateShow } from '../model';
import { sampleCadCue } from '../mvrCadPreview';
import { factory } from '../patchCommands';
import { applyPersonality } from '../personalities';
import { createShow, fixture, makeLayer } from '../presets';
import { emptyDesk, stepValue } from '../recipeDesk';
import { defaultSpread } from '../selectionGrid';
import { editTracking } from '../tracking';

const wash = 'rogue-r2x-wash-15';
const target = { index: 0, to: 'b', x: 4, depth: 3 };
const stop = { kind: 'move', owner: 'operator', protected: true } as const;

function rig() {
  const show = createShow('blank');
  show.fixtures = ['a', 'b', 'other'].map((id, i) => applyPersonality(
    fixture('moving_head', 'truss', 0.2 + 0.25 * i, 0.18, 0.3, { id, name: id, dmxChannel: 65 * i + 1 }),
    factory.find(p => p.catalog === 'rivale-65')!,
    true,
  ));
  show.cues[0].layers = [makeLayer({
    target: 'truss', signal: 'off', movement: 'pendulum',
    choreography: {
      beats: 16, loop: true,
      keys: [
        { at: 0, ease: 'smooth', zoom: 14.11, iris: 0.78, frost: 0.46 },
        { at: 8, ease: 'smooth', zoom: 23.38, iris: 0.69, frost: 0.65 },
        { at: 16, ease: 'smooth', zoom: 14.11, iris: 0.78, frost: 0.46 },
      ],
    },
  })];
  show.cues[0].tracking = { a: {
    fixedGobo: { ...stop, value: 'rivale-65:2' }, blade1a: { ...stop, value: 0.3 },
  } };
  const choices = new Map([['a', wash]]);
  const { groups, needs } = adaptationPlan(validateShow(show), 'a', wash, choices);
  const plan: CadAdaptation = {
    key: wash,
    routes: needs.map(({ first, attribute }) => ({ first, attribute, to: 'b' })),
    acknowledged: groups.map(g => g.key),
  };
  const plans = new Map([['a', plan]]);
  const staged = routedReplacements(show, choices, plans);
  return { staged, show, choices, plan, plans };
}

it('matches a transferred beam by freezing the fitted entry aperture only on this receiver and cue', () => {
  const { staged, show, choices, plan, plans } = rig();
  const untouched = structuredClone(staged);
  const entry = holdOptics(staged, 0, 'b');
  expect(entry.iris).toBeCloseTo(0.7800044760025229, 10);
  expect(entry.frost).toBe(0.5);
  expect(entry.fixedGobo).toBe('rivale-65:2');
  expect(entry.native?.blade1a).toBe(0.3);
  const source = sampleCadCue(show, { index: 0 }, 0).motor;
  const original = beamSpot(beamRig(show), 'a', source);
  const mark = { ...target, ...original.hit!, diameter: original.diameter! };
  plan.holds = [mark];
  const fit = deckZoom(beamRig(staged), 'b', mark, mark.diameter, entry);
  expect(widthHoldIssue(staged, 'a', 0, 'b')).toBeUndefined();
  const applied = applyAimHolds(staged, plans);
  expect(applied.cues[0].layers).toEqual(untouched.cues[0].layers);
  expect(applied.cues[0].tracking?.other).toBeUndefined();
  expect(staged).toEqual(untouched);
  const review = prepareProduction(show, choices, 'prism', undefined, undefined, undefined, plans);
  for (const saved of [applied, review.show]) {
    expect(() => assertWidthsKept(saved, plans)).not.toThrow();
    expect(saved.fixtures.map(f => f.enabled)).toEqual([false, false, true]);
    expect(saved.cues[0].tracking!.b).toMatchObject({
      zoom: { ...stop, value: fit.zoom },
      iris: { ...stop, value: entry.iris },
      frost: { ...stop, value: entry.frost },
    });
    const ids = new Set(['a', 'b']);
    const virtual = virtualReplacements(ids, saved, ids);
    for (const fraction of [0, 0.25, 0.55, 0.95]) {
      const frame = sampleCadCue(virtual, { index: 0 }, fraction).motor;
      const spot = beamSpot(beamRig(virtual), 'b', frame);
      expect(spot.hit?.x).toBeCloseTo(mark.x, 4);
      expect(spot.hit?.depth).toBeCloseTo(mark.depth, 4);
      expect(spot.diameter).toBeCloseTo(fit.diameter, 6);
      expect(spot.diameter).toBeCloseTo(mark.diameter, 2);
    }
    for (const attr of ['zoom', 'iris', 'frost'] as const) {
      const edit = { id: 'b', attr, owner: 'assistant', operation: 'clear' } as const;
      expect(() => editTracking(saved.cues, { ...edit, index: 0 })).toThrow(/protected/i);
      expect(saved.cues[1].tracking!.b[attr]).toEqual({ value: null, kind: 'restore', owner: 'operator' });
      expect(() => editTracking(saved.cues, { ...edit, index: 1 })).toThrow(/protected/i);
    }
  }
});

it('keeps subsequent lens instructions and replays position-only edits without changing beam programming', () => {
  const { staged, plan, plans } = rig();
  const next = { zoom: { ...stop, value: 17 }, iris: { ...stop, value: 0.6 }, frost: { ...stop, value: 0.25 } };
  staged.cues[1].tracking = { b: next };
  plan.holds = [{ ...target, diameter: 2 }];
  const result = applyAimHolds(staged, plans);
  expect(result.cues[1].tracking!.b).toMatchObject(next);
  expect(() => validateShow(result)).not.toThrow();
  const altered = structuredClone(result);
  altered.cues[0].tracking!.b.frost!.value = 0.75;
  expect(() => assertWidthsKept(altered, plans)).toThrow();
  plan.holds = [target];
  const position = applyAimHolds(staged, plans);
  for (const attr of ['zoom', 'iris', 'frost'] as const) expect(position.cues[0].tracking!.b[attr]).toBeUndefined();
  expect(position.cues[1].tracking!.b).toMatchObject(next);
});

it('refuses hidden overrides of tracking, keyed optics, links, timing, marks, recipes and playback claims', () => {
  const { staged, plan, plans } = rig();
  const cue = staged.cues[0], layer = cue.layers[0];
  const issue = () => widthHoldIssue(staged, 'a', 0, 'b');
  plan.holds = [{ ...target, diameter: 2 }];
  for (const attr of ['zoom', 'iris', 'frost'] as const) {
    const row = cue.tracking!.b;
    row[attr] = { ...stop, value: attr === 'zoom' ? 17 : 0.5 };
    expect(issue()).toContain('tracking');
    expect(widthHoldIssue(staged, 'a', 1, 'b')).toContain('tracking');
    expect(aimHoldIssue(staged, 'a', 0, 'b')).toBeUndefined();
    expect(() => applyAimHolds(staged, plans)).toThrow(/tracking/i);
    delete row[attr];
    layer.program = { pinned: [attr] };
    expect(issue()).toMatch(/protected/i);
    delete layer.program;
    cue.transition = { individual: { b: { [attr]: { start: 0, end: 1, ease: 'smooth' } } } };
    expect(issue()).toMatch(/timing/i);
    delete cue.transition;
    cue.marks = { b: { mode: 'early', duration: 1, delay: 0, settle: 0, lanes: [attr] } };
    expect(issue()).toMatch(/mark/i);
    delete cue.marks;
    const x = { ...makeExecutor(3, [cue]), trackingPriority: 10 };
    staged.executors = [x];
    x.steps[0].tracking = { b: {} };
    x.steps[0].tracking.b[attr] = { ...stop, value: attr === 'zoom' ? 17 : 0.5 };
    expect(issue()).toMatch(/playback 3/i);
    delete staged.executors;
  }
  layer.program = { fields: { choreography: 'operator' } };
  expect(issue()).toMatch(/protected/i);
  delete layer.program;
  layer.links = { beam: 'custom' };
  expect(issue()).toMatch(/linked/i);
  delete layer.links;
  const desk = (staged.desk = emptyDesk());
  desk.groups = [{ n: 1, name: 'Rig', points: [{ id: 'b', x: 0, y: 0, z: 0 }] }];
  desk.presets = [{ n: 1, name: 'Zoom', scope: 'universal', attr: 'zoom', bpm: 0, master: 0, steps: [stepValue(10)] }];
  cue.recipes = [{ group: 1, preset: 1, part: 0, spread: defaultSpread, timed: false }];
  expect(issue()).toMatch(/recipe/i);
});

it('rejects injected, nonphysical and unreachable diameters without leaving any partial edits', () => {
  const { staged, plan, plans } = rig();
  const before = structuredClone(staged);
  for (const diameter of [null, undefined, 0, -0.1, '2', [], {}, Infinity, NaN]) {
    expect(() => assertAimHold({ ...target, diameter })).toThrow(/cue/i);
  }
  expect(() => assertAimHold({ ...target, get diameter() { throw Error('Getter ran'); } })).toThrow(/cue/i);
  expect(() => assertAimHold({ ...target, diameter: 2, zoom: 14 })).toThrow();
  plan.holds = [{ ...target, diameter: 2 }, { ...target, index: 1, diameter: 99999 }];
  expect(() => applyAimHolds(staged, plans)).toThrow();
  expect(staged).toEqual(before);
  staged.master = 0;
  expect(() => holdOptics(staged, 0, 'b')).toThrow(/master/i);
  expect(() => holdOptics(staged, 0, 'missing')).toThrow();
});
