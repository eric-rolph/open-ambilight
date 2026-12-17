import { expect, it } from 'vitest';
import { adaptationPlan, adaptedReplacements, routedReplacements, type CadAdaptation } from '../cadAdapt';
import { activeBeamTransfers, aimHoldIssue, applyAimHolds, assertAimHold, assertWidthsKept, type AimHold } from '../cadAimHold';
import { beamRig, beamSpot, deckAim, deckAxis } from '../cadBeam';
import { solveBeamKeys } from '../cadBeamFollow';
import { prepareProduction, virtualReplacements } from '../cadProduction';
import { makeExecutor } from '../executorDesign';
import { validateShow } from '../model';
import type { CadCue } from '../mvrCadChoreography';
import { sampleCadCue } from '../mvrCadPreview';
import { factory } from '../patchCommands';
import { applyPersonality } from '../personalities';
import { createShow, fixture, makeLayer } from '../presets';
import { assertProgramKept } from '../programming';
import { emptyDesk, stepValue } from '../recipeDesk';
import { createPiece } from '../scenic';
import { defaultSpread } from '../selectionGrid';
import { serializeTourShow } from '../tourShow';
import { editTracking, trackedSource } from '../tracking';

const wash = 'rogue-r2x-wash-15';
const mark = { index: 0, to: 'b', x: 4, depth: 3 };
const wheel = { kind: 'move', owner: 'assistant', value: 'rivale-65:2' } as const;
const blade = { kind: 'move', owner: 'operator', protected: true, value: 0.3 } as const;
function rig(receiver = 'b') {
  const show = createShow('blank');
  show.fixtures = ['a', receiver, 'other'].map((id, i) =>
    applyPersonality(
      fixture('moving_head', 'truss', 0.25 + 0.25 * i, 0.2, 0.25, { id, name: id, dmxChannel: 65 * i + 1 }),
      factory.find(p => p.catalog === 'rivale-65')!,
      true,
    ),
  );
  for (const q of show.cues)
    q.layers = [makeLayer({ target: 'truss', movement: 'pendulum', signal: 'off' })];
  show.cues[0].focus = { a: { pan: 12, tilt: 6 } };
  show.cues[0].program = { fields: { focus: 'operator' } };
  show.cues[0].tracking = { a: { fixedGobo: wheel, blade1a: blade } };
  show.cues[2].tracking = { a: { fixedGobo: { ...wheel, value: null } } };
  show.cues[4].tracking = { a: { blade1a: { ...blade, value: null } } };
  const choices = new Map([['a', wash]]);
  const { groups, needs } = adaptationPlan(validateShow(show), 'a', wash, choices);
  const plan: CadAdaptation = {
    key: wash,
    routes: needs.map(({ first, attribute }) => ({ first, attribute, to: receiver })),
    acknowledged: groups.map(g => g.key),
  };
  const plans = new Map([['a', plan]]);
  const staged = routedReplacements(show, choices, plans);
  return { staged, show, choices, plan, plans };
}

it('re-aims one cue at the same deck point from another mount, even after a rescore', () => {
  const { staged, show, choices, plan, plans } = rig();
  const original = structuredClone(show);
  const row = { index: 0 } as CadCue;
  const baseline = sampleCadCue(show, row, 0.35).motor;
  const point = beamSpot(beamRig(show), 'a', baseline).hit!;
  expect(point).toBeDefined();
  plan.holds = [{ ...mark, ...point }];
  const review = prepareProduction(show, choices, 'prism', undefined, undefined, undefined, plans);
  const next = review.show;
  expect(next.fixtures.map(f => f.enabled)).toEqual([false, false, true]);
  const expected = deckAim(beamRig(staged), 'b', point);
  const active = new Set(['a', 'b']);
  const virtual = virtualReplacements(active, next, active);
  for (const fraction of [0, 0.35, 0.9]) {
    const revised = sampleCadCue(virtual, row, fraction).motor;
    const hit = beamSpot(beamRig(virtual), 'b', revised).hit!;
    expect(hit.x).toBeCloseTo(point.x, 3);
    expect(hit.depth).toBeCloseTo(point.depth, 3);
  }
  const tracking = next.cues[0].tracking!.b;
  expect(tracking.fixedGobo).toEqual(staged.cues[0].tracking!.b.fixedGobo);
  expect(tracking.blade1a).toEqual(staged.cues[0].tracking!.b.blade1a);
  for (const attr of ['pan', 'tilt'] as const) {
    expect(tracking[attr]).toEqual({ value: expected[attr], kind: 'move', protected: true, owner: 'operator' });
    expect(next.cues[1].tracking!.b[attr]).toEqual({ value: null, kind: 'restore', owner: 'operator' });
    const edit = { id: 'b', attr, owner: 'assistant' } as const;
    expect(() => editTracking(next.cues, { ...edit, operation: 'track', value: 0, index: 0 })).toThrow(/protected/i);
    expect(() => editTracking(next.cues, { ...edit, operation: 'clear', index: 1 })).toThrow(/protected/i);
    expect(() => editTracking(next.cues, { ...edit, operation: 'track', value: 0, index: 2 })).not.toThrow();
  }
  expect(show).toEqual(original);
  delete plan.holds;
  expect(adaptedReplacements(show, choices, plans)).toEqual(staged);
});

function movement() {
  return [
    { time: 0, x: mark.x, depth: mark.depth },
    { time: 1.25, x: 4.4, depth: 3.5 },
    { time: 3, x: 5.5, depth: 2.75 },
  ];
}

it('keeps both protected motor lanes, releases them together and holds only the entry width through a rescore and reload', () => {
  const { staged, show, choices, plan, plans } = rig();
  const path = movement();
  const hold = { ...mark, path, diameter: 2.5 };
  assertAimHold(hold);
  plan.holds = [hold];
  const original = structuredClone({ staged, plans, show });
  const receiver = beamRig(staged);
  const target = solveBeamKeys(receiver, mark.to, path);
  const applied = applyAimHolds(staged, plans);
  const scored = prepareProduction(show, choices, 'prism', undefined, undefined, undefined, plans).show;
  const saved = validateShow(JSON.parse(serializeTourShow(scored)));
  expect({ staged, plans, show }).toEqual(original);
  for (const next of [applied, scored, saved]) {
    assertWidthsKept(next, plans);
    const { pan, tilt, zoom } = next.cues[0].tracking!.b;
    expect(zoom).toMatchObject({ protected: true, owner: 'operator', kind: 'move' });
    expect(zoom!.keys).toBeUndefined();
    for (const attr of ['pan', 'tilt'] as const) {
      const move = next.cues[0].tracking!.b[attr]!;
      expect(move).toEqual({
        owner: 'operator', protected: true, kind: 'move', value: target[0][attr],
        keys: path.map(({ time }, i) => ({ time, value: target[i][attr] })),
      });
      expect(next.cues[1].tracking!.b[attr]).toEqual({ value: null, kind: 'restore', owner: 'operator' });
      const edit = { id: 'b', index: 0, attr, owner: 'assistant', operation: 'track', value: move.value! } as const;
      const keys = structuredClone(move.keys!);
      keys[1].value += 0.1;
      expect(() => editTracking(next.cues, { ...edit, keys })).toThrow(/protected/i);
      expect(() => editTracking(next.cues, { ...edit, index: 1, operation: 'clear' })).toThrow(/protected/i);
      const altered = structuredClone(next.cues);
      altered[0].tracking!.b[attr]!.keys = keys;
      expect(() => assertProgramKept(next.cues, altered, next.duration, next.duration)).toThrow();
    }
    for (let i = 0; i < path.length; i++) {
      const hit = deckAxis(receiver, mark.to, { pan: pan!.keys![i].value, tilt: tilt!.keys![i].value })!.hit;
      expect(hit.x).toBeCloseTo(path[i].x, 8);
      expect(hit.depth).toBeCloseTo(path[i].depth, 8);
    }
  }
});

it('rejects forged path structure and later invalid edits without applying the opening correction', () => {
  const { staged, plan, plans } = rig();
  const before = structuredClone(staged);
  const [a, b, c] = movement();
  for (const path of [
    undefined, [], [a], [a, c, b], [a, a], [a, , c], [{ ...a, time: 0.1 }, b],
    [{ ...a, x: 4.1 }, b], [{ ...a, depth: 3.1 }, b], [a, { ...b, x: NaN }],
    [a, { ...b, zoom: 5 }], [a, { ...b, get time() { throw Error('Getter evaluated'); } }],
    Array.from({ length: 129 }, (_, i) => ({ ...a, time: i / 40 })),
  ]) {
    const hold = { ...mark, path };
    expect(() => assertAimHold(hold)).toThrow(/mark/i);
    plan.holds = [hold as AimHold];
    expect(() => applyAimHolds(staged, plans)).toThrow(/mark/i);
  }
  plan.holds = [{ ...mark, path: [a, b, { ...c, time: staged.cues[1].time + 0.1 }] }];
  expect(() => applyAimHolds(staged, plans)).toThrow(/within this cue/i);
  plan.holds = [{ ...mark, path: [a, b, { ...c, depth: staged.venue.depth + 0.1 }] }];
  expect(() => applyAimHolds(staged, plans)).toThrow(/deck/i);
  expect(staged).toEqual(before);
  plan.holds = [{ ...mark, path: [a, b, c] }];
  staged.set = [{
    ...createPiece('box', staged.venue), name: 'Podium', x: b.x, z: b.depth,
    y: 0.03, height: 0.06, width: 0.25, depth: 0.25,
  }];
  expect(() => deckAim(beamRig(staged), mark.to, a)).not.toThrow();
  expect(() => applyAimHolds(staged, plans)).toThrow(/Podium/);
  expect(staged.cues).toEqual(before.cues);
});

it('requires the last matching transfer, even when just one of two optical moves is still active', () => {
  const { staged, plan, plans } = rig();
  expect(activeBeamTransfers(staged, plans, 0)).toEqual([
    { source: 'a', to: 'b', attributes: ['fixedGobo', 'blade1a'] },
  ]);
  expect(activeBeamTransfers(staged, plans, 2)[0].attributes).toEqual(['blade1a']);
  expect(activeBeamTransfers(staged, plans, 4)).toEqual([]);
  expect(aimHoldIssue(staged, 'a', 3, 'b')).toBeUndefined();
  expect(aimHoldIssue(staged, 'a', 4, 'b')).toMatch(/no active/i);
  plan.holds = [{ ...mark, index: 2 }];
  expect(() => applyAimHolds(staged, plans)).not.toThrow();
  plan.routes = plan.routes.filter(r => r.attribute === 'fixedGobo');
  expect(() => applyAimHolds(staged, plans)).toThrow(/no active/i);
  const route = staged.cues[0].tracking!.b.fixedGobo!.transfers![0];
  route.generated = 'source';
  expect(activeBeamTransfers(staged, plans, 1)).toEqual([]);
  delete route.generated;
  route.to.start++;
  expect(activeBeamTransfers(staged, plans, 1)).toEqual([]);
});

it('handles adjacent holds out of order and never overwrites the next explicit boundary', () => {
  const { staged, plan, plans } = rig('__proto__');
  const to = '__proto__';
  plan.holds = [{ ...mark, to, index: 1, x: 2 }, { ...mark, to }];
  const prior = { ...blade, value: 13 };
  staged.cues[2].tracking![to].pan = prior;
  const before = structuredClone(staged);
  const next = applyAimHolds(staged, plans);
  expect(staged).toEqual(before);
  expect(next.cues[2].tracking![to].pan).toEqual(prior);
  expect(trackedSource(next.cues, 3, to, 'tilt')).toMatchObject({ index: 2, kind: 'restore', value: null });
  expect(trackedSource(next.cues, 1, to, 'pan')).toMatchObject({ index: 1, protected: true });
  expect(validateShow(next)).toBeTruthy();
  expect(() => applyAimHolds(next, plans)).toThrow(/tracking/);
});

it('rejects stale, malformed, duplicated or out-of-deck holds atomically', () => {
  const { staged, plan, plans } = rig();
  const before = structuredClone(staged);
  expect(applyAimHolds(staged, plans)).toBe(staged);
  for (const invalid of [
    undefined, {}, [], [null], [mark, mark], [{ ...mark, index: 1.2 }], [{ ...mark, index: 7 }],
    [{ ...mark, index: 5 }], [{ ...mark, x: NaN }], [{ ...mark, depth: -1 }], [{ ...mark, depth: Infinity }],
    [{ ...mark, x: staged.venue.width + 1 }], [{ ...mark, depth: staged.venue.depth + 1 }],
    [{ ...mark, pan: 44 }], [{ ...mark, playback: 2 }], [{ ...mark, to: 'a' }], [{ ...mark, to: 'other' }],
    [{ ...mark, get x() { throw Error('Getter evaluated'); } }],
  ]) {
    plan.holds = invalid as AimHold[];
    expect(() => applyAimHolds(staged, plans)).toThrow(/cue|deck|transfer/i);
  }
  expect(staged).toEqual(before);
  plan.holds = [mark];
  staged.fixtures[1].rotation = 30;
  expect(() => applyAimHolds(staged, plans)).toThrow(/mount/);
  expect(staged.cues[0].tracking!.b.pan).toBeUndefined();
});

it('refuses overlapping marks, protected motion, timed parts, saved focus, carried axes and recipe claims', () => {
  const { staged, plan, plans } = rig();
  plan.holds = [{ ...mark, index: 1 }];
  const q = staged.cues[1];
  const issue = () => aimHoldIssue(staged, 'a', 1, 'b');
  q.focus.b = { pan: 1, tilt: 8 };
  expect(issue()).toMatch(/focus/i);
  delete q.focus.b;
  q.layers[0].program = { fields: { movement: 'operator' } };
  expect(issue()).toMatch(/movement/i);
  delete q.layers[0].program;
  q.layers[0].point = { x: 0.1, y: 1, depth: 0.8 };
  expect(issue()).toMatch(/point/i);
  delete q.layers[0].point;
  q.transition = { individual: { b: { position: { start: 0, end: 1, ease: 'smooth' } } } };
  expect(issue()).toMatch(/timing/i);
  delete q.transition;
  staged.cues[0].tracking!.b.tilt = blade;
  expect(issue()).toMatch(/tilt/i);
  staged.cues[0].tracking!.b.tilt = { ...blade, value: null };
  expect(issue()).toMatch(/tilt/i);
  delete staged.cues[0].tracking!.b.tilt;
  q.layers[0].level = 0;
  staged.cues[2].marks = { b: { mode: 'early', duration: 1, delay: 0, settle: 0, lanes: ['tilt'] } };
  expect(issue()).toMatch(/mark/i);
  delete staged.cues[2].marks;
  const d = (staged.desk = emptyDesk());
  d.groups = [{ n: 1, name: 'Rig', points: [{ id: 'b', x: 0, y: 0, z: 0 }] }];
  d.presets = [{ n: 1, name: 'Target', scope: 'universal', attr: 'tilt', bpm: 0, master: 0, steps: [stepValue(5)] }];
  q.recipes = [{ group: 1, preset: 1, part: 0, spread: defaultSpread, timed: false }];
  expect(issue()).toMatch(/recipe/i);
  expect(() => applyAimHolds(staged, plans)).toThrow(/recipe/i);
});

it('shows playback transfers separately and refuses to claim a position owned by another playback', () => {
  const { show, choices, plan, plans } = rig();
  const x = { ...makeExecutor(3, show.cues.slice(0, 2)), trackingPriority: 50 };
  show.executors = [x];
  x.steps[0].tracking = { a: { fixedGobo: wheel } };
  plan.routes.push({ playback: 3, first: 1, attribute: 'fixedGobo', to: 'b' });
  const staged = routedReplacements(show, choices, plans);
  expect(activeBeamTransfers(staged, plans, 1, 3)[0].attributes).toEqual(['fixedGobo']);
  expect(activeBeamTransfers(staged, plans, 0, 4)).toEqual([]);
  expect(aimHoldIssue(staged, 'a', 1, 'b')).toBeUndefined();
  staged.executors![0].steps[1].tracking = { b: { pan: blade } };
  expect(aimHoldIssue(staged, 'a', 1, 'b')).toMatch(/playback 3/i);
  delete staged.executors;
  staged.take = [{ at: 0, action: 'reclaim', executor: x.id, target: { fixture: 'b', attr: 'all' } }];
  expect(aimHoldIssue(staged, 'a', 1, 'b')).toMatch(/recorded/i);
});
