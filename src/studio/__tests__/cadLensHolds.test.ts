import { expect, it } from 'vitest';
import { adaptationPlan, adaptedReplacements, routedReplacements, type CadAdaptation } from '../cadAdapt';
import { applyAimHolds, assertAimHold, assertWidthsKept, holdOptics, type AimHold } from '../cadAimHold';
import { beamRig, deckDiameter } from '../cadBeam';
import { crewSheet } from '../cadCrewSheet';
import { prepareProduction, virtualReplacements } from '../cadProduction';
import { readCadReview, saveCadReview } from '../cadReviewFile';
import { spareId, withSpare } from '../cadSpare';
import { equipmentRequest } from '../cadSpareRequest';
import { makeExecutor } from '../executorDesign';
import { validateShow } from '../model';
import { defaultCad } from '../mvrCad';
import { sampleCadCue } from '../mvrCadPreview';
import { inspectMvr } from '../mvrScene';
import { factory } from '../patchCommands';
import { applyPersonality } from '../personalities';
import { exportPortablePlot } from '../portablePlot';
import { createShow, fixture, makeLayer } from '../presets';
import { serializeTourShow } from '../tourShow';
import { editTracking } from '../tracking';

function rig() {
  const show = createShow('blank');
  show.fixtures = ['a', 'b'].map((id, i) => applyPersonality(
    fixture('moving_head', 'truss', 0.2 + i * 0.1, 0.3, 0.5, { id, name: id, dmxChannel: i * 65 + 1 }),
    factory.find(p => p.catalog === 'rivale-65')!, true,
  ));
  show.cues[0].layers = [makeLayer({ target: 'truss', signal: 'off', iris: 0.63 })];
  show.cues[0].tracking = {
    a: { fixedGobo: { kind: 'move', value: 'rivale-65:2', owner: 'operator', protected: true } },
  };
  validateShow(show);
  const key = 'rogue-r2x-wash-15';
  const choices = new Map([['a', key]]);
  const spare = { universe: 12, start: 200, x: 5.45, height: 6.5, depth: 3.25 };
  const to = spareId('a');
  const { groups } = adaptationPlan(withSpare(show, 'a', spare, choices), 'a', key, choices, spare);
  const path = [{ time: 0, x: 5.34, depth: 2.18 }, { time: 2, x: 5.6, depth: 2.28 }, { time: 4, x: 5.8, depth: 2.4 }];
  const widths = [{ time: 0, diameter: 2.08 }, { time: 1.375, diameter: 1.4 }, { time: 5, diameter: 2.32 }];
  const hold = { index: 0, to, x: path[0].x, depth: path[0].depth, diameter: widths[0].diameter, path, widths };
  const plan: CadAdaptation = {
    key, spare, acknowledged: groups.map(g => g.key),
    routes: [{ first: 1, attribute: 'fixedGobo', to }], holds: [hold],
  };
  const plans = new Map([['a', plan]]);
  const staged = routedReplacements(show, choices, plans);
  return { show, choices, plans, plan, staged, hold, to };
}

it('replays an independent lens clock through a rescore and a native reload, with a cue-only release', () => {
  const { show, choices, plans, staged, hold, to } = rig();
  const before = structuredClone({ show, plans, staged });
  const optics = holdOptics(staged, 0, to);
  const applied = applyAimHolds(staged, plans);
  const review = prepareProduction(show, choices, 'prism', undefined, undefined, undefined, plans);
  const saved = validateShow(JSON.parse(serializeTourShow(review.show)));
  expect({ show, plans, staged }).toEqual(before);
  for (const result of [applied, review.show, saved]) {
    assertWidthsKept(result, plans);
    const row = result.cues[0].tracking![to];
    expect(row.zoom).toMatchObject({ kind: 'move', owner: 'operator', protected: true });
    expect(row.zoom!.keys!.map(k => k.time)).toEqual([0, 1.375, 5]);
    expect(row.pan!.keys!.map(k => k.time)).toEqual([0, 2, 4]);
    expect(row.iris?.value).toBe(optics.iris);
    expect(row.frost?.value).toBe(optics.frost ?? 0);
    expect(result.cues[1].tracking![to].zoom).toEqual({ kind: 'restore', owner: 'operator', value: null });
    const virtual = virtualReplacements(new Set(['a', 'b']), result, review.auditionIds, review.planned);
    for (const { time, diameter } of hold.widths) {
      const frame = sampleCadCue(virtual, { index: 0 }, time / (result.cues[1].time - result.cues[0].time));
      // A rescore can black out this instant. Check the motor pose even in the dark.
      const aim = frame.motor.aim.get(to)!;
      const actual = deckDiameter(beamRig(virtual), to, { ...aim, zoom: aim.zoom! });
      expect(Math.abs(actual - diameter)).toBeLessThanOrEqual(0.02);
    }
    expect(() => editTracking(result.cues, {
      index: 0, id: to, attr: 'zoom', operation: 'clear', owner: 'assistant',
    })).toThrow(/protected/i);
  }
  for (const attr of ['pan', 'tilt', 'zoom'] as const) {
    for (const field of ['value', 'time'] as const) {
      const altered = structuredClone(saved);
      altered.cues[0].tracking![to][attr]!.keys![1][field] += 0.01;
      expect(() => assertWidthsKept(altered, plans)).toThrow(/held beam/i);
    }
  }
});

it('rejects malformed, out-of-cue, unreachable and conflicting widths without partial position changes', () => {
  const { plans, plan, hold, staged, to } = rig();
  const before = structuredClone(staged);
  const [a, b, c] = hold.widths;
  for (const widths of [
    undefined, null, [], [a], [a, a], [a, c, b], [a, , c], [{ ...a, time: 0.1 }, b],
    [{ ...a, diameter: 2 }, b], [a, { ...b, time: 0.009 }], [a, { ...b, time: 3601 }],
    [a, { ...b, get diameter() { throw Error('Getter ran'); } }], [a, { ...b, zoom: 9 }],
    ...[NaN, Infinity, 0, -1, '2'].map(diameter => [a, { ...b, diameter }]),
    Array.from({ length: 129 }, (_, i) => ({ ...a, time: i / 40 })),
  ]) {
    plan.holds = [{ ...hold, widths } as AimHold];
    expect(() => applyAimHolds(staged, plans)).toThrow(/diameter/i);
  }
  const { path, diameter, ...rest } = hold;
  expect(() => assertAimHold({ ...rest, path })).toThrow(/diameter/i);
  expect(() => assertAimHold({ ...rest, diameter })).toThrow(/path/i);
  plan.holds = [{ ...hold, widths: [a, { ...b, time: staged.cues[1].time + 0.1 }] }];
  expect(() => applyAimHolds(staged, plans)).toThrow(/within this cue/i);
  plan.holds = [{ ...hold, widths: [a, { ...b, diameter: 999 }] }];
  expect(() => applyAimHolds(staged, plans)).toThrow(/diameter/i);
  plan.holds = [hold, hold];
  expect(() => applyAimHolds(staged, plans)).toThrow(/one deck point/i);
  plan.holds = [hold];
  expect(staged).toEqual(before);
  const playback = makeExecutor(3, [staged.cues[0]]);
  playback.steps[0].tracking = { [to]: { zoom: { value: 17, kind: 'move', owner: 'operator' } } };
  expect(() => applyAimHolds({ ...staged, executors: [playback] }, plans)).toThrow(/playback 3/i);
});

async function resign(file: string, edit: (data: any) => void) {
  const { checksum, ...data } = JSON.parse(file);
  edit(data);
  const normalized = JSON.stringify(data, (_, v) => v && typeof v === 'object' && !Array.isArray(v)
    ? Object.fromEntries(Object.keys(v).sort().map(key => [key, v[key]])) : v);
  const bytes = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(normalized));
  return JSON.stringify({ ...data, checksum: Array.from(new Uint8Array(bytes), b => b.toString(16).padStart(2, '0')).join('') });
}

it('saves physical intent in review 8, lists both clocks for the crew and retains review 7 for entry width only', async () => {
  const { show, choices, plans, plan, hold } = rig();
  const study = await inspectMvr(exportPortablePlot(show.fixtures, show.venue, show.set), show.venue, show);
  const proposal = { choices, adaptations: plans, style: '', originalLooks: new Set<string>() };
  const { widths, ...entry } = hold;
  for (const timed of [true, false]) {
    plan.holds = [timed ? hold : entry];
    const file = await saveCadReview(show, study, defaultCad, proposal);
    expect(JSON.parse(file).format).toBe('open-ambilight/cad-review-' + (timed ? 8 : 7));
    const { production } = await readCadReview(file, show, study);
    expect(production).toEqual(proposal);
    const ready = adaptedReplacements(show, production!.choices, production!.adaptations);
    const report = equipmentRequest(show, ready, choices, plans);
    expect(report.format).toBe('open-ambilight/equipment-request-' + (timed ? 3 : 2));
    const target = report.requests[0].deckTargetsM![0];
    expect(target.path![1]).toEqual({ secondsFromGo: 2, x: 5.6, depth: 2.28 });
    const sheet = crewSheet('Stage', report);
    if (timed) {
      expect(target.widths).toEqual(widths.map(({ time, diameter }) => ({ secondsFromGo: time, diameter })));
      expect(sheet).toContain('Timed beam diameter');
      expect(sheet).toContain('1.375 s</td><td>1.400 m');
      expect(sheet).not.toContain('Width targets apply at cue entry.');
      ready.cues[0].tracking![hold.to].zoom!.keys![1].time += 0.1;
      expect(() => equipmentRequest(show, ready, choices, plans)).toThrow(/held beam/i);
      const older = await resign(file, data => { data.format = 'open-ambilight/cad-review-7'; });
      await expect(readCadReview(older, show, study)).rejects.toThrow();
      const altered = await resign(file, data => { data.production.adaptations[0][1].holds[0].widths[1].diameter = 1.8; });
      await expect(readCadReview(altered, show, study)).rejects.toThrow(/cue transfers differ/i);
    } else {
      expect(target).not.toHaveProperty('widths');
      expect(sheet).not.toContain('Timed beam diameter');
      expect(sheet).toContain('Width targets apply at cue entry.');
    }
  }
});
