import { expect, it } from 'vitest';
import { EMPTY_AUDIO_ANALYSIS as audio } from '../../driver/audioReactive';
import { adaptationPlan, adaptationPreview, adaptedReplacements, type CadAdaptation } from '../cadAdapt';
import { activeFixtureIds, prepareProduction, virtualReplacements } from '../cadProduction';
import { cadReplacements } from '../cadReplacements';
import { ShowEngine } from '../engine';
import { exportCsv, importCsv } from '../exchange';
import { validateShow } from '../model';
import { factory } from '../patchCommands';
import { applyPersonality } from '../personalities';
import { createShow, fixture, makeLayer } from '../presets';

const wash = 'rogue-r2x-wash-15';
const wheel = { owner: 'operator', kind: 'move', value: 'rivale-65:2', protected: true } as const;
const transferred = (from: string, to: string) => ({
  fixedGobo: {
    ...wheel,
    transfers: [expect.objectContaining({
      ...wheel, first: 1, attribute: 'fixedGobo',
      from: expect.objectContaining({ id: from }), to: expect.objectContaining({ id: to }),
    })],
  },
});
function rig() {
  const show = createShow('blank');
  show.equipmentPreview = false;
  show.fixtures = ['a', 'b', 'c', 'd'].map((id, i) =>
    applyPersonality(
      fixture('moving_head', 'truss', 0.2 + 0.15 * i, 0.3, 0.5, { id, name: id, dmxChannel: 65 * i + 1 }),
      factory.find((p) => p.catalog === 'rivale-65')!,
      true,
    ),
  );
  show.cues[0].layers = [makeLayer({ target: 'truss', iris: 0.51, frost: 0.24, focusDistance: 0.44 })];
  show.cues[0].tracking = { a: { fixedGobo: wheel } };
  const choices = new Map([['a', wash]]);
  const { groups } = adaptationPlan(validateShow(show), 'a', wash, choices);
  const intent: CadAdaptation = {
    key: wash,
    routes: [{ first: 1, attribute: 'fixedGobo', to: 'b' }],
    acknowledged: groups.map((g) => g.key),
  };
  return { show, choices, intent, plans: new Map([['a', intent]]) };
}
it('keeps shared layer optics on other fixtures and limits only the virtual wash, including CSV round trips', () => {
  const { show, choices, plans } = rig();
  const before = structuredClone(show);
  expect(() => cadReplacements(show, choices)).toThrow();
  const review = prepareProduction(show, choices, '', undefined, undefined, undefined, plans);
  expect(review.receivers).toEqual(new Set(['b']));
  expect(review.show.fixtures.map((f) => f.enabled)).toEqual([false, false, true, true]);
  expect(review.show.cues[0].layers).toEqual(before.cues[0].layers);
  expect(review.show.cues[0].tracking).toEqual({ b: transferred('a', 'b') });
  expect(importCsv(exportCsv(review.show.fixtures))).toEqual(review.show.fixtures);
  const active = virtualReplacements(activeFixtureIds(show), review.show, review.auditionIds);
  // Existing heads can snap a requested value to a documented stop.
  // Compare the rendered result to that same head before the change.
  const render = (scene: typeof show) => {
    const renderer = new ShowEngine();
    renderer.prepare(scene.fixtures);
    return renderer.render({ show: scene, cue: scene.cues[0], time: 0, mix: 1, audio, blackout: false });
  };
  const reference = render(before),
    frame = render(active);
  for (const key of ['iris', 'frost', 'focusDistance'] as const) {
    expect(frame.aim.get('a')![key]).toBeUndefined();
    expect(reference.aim.get('c')![key]).toBeGreaterThan(0);
    expect(frame.aim.get('c')![key]).toEqual(reference.aim.get('c')![key]);
  }
  expect(show).toEqual(before);
});
it('does not suggest a receiver already reserved by another staged head', () => {
  const { show, choices, intent, plans } = rig();
  show.cues[0].tracking!.c = { fixedGobo: wheel };
  const next = adaptationPreview(show, 'c', choices, plans);
  expect(adaptationPlan(next.show, 'c', wash, next.choices).needs[0].targets).toEqual(['d']);
  choices.set('c', wash);
  plans.set('c', structuredClone(intent));
  const before = structuredClone(show);
  expect(() => adaptedReplacements(show, choices, plans)).toThrow();
  plans.get('c')!.routes[0].to = 'd';
  const result = adaptedReplacements(show, choices, plans);
  expect(result.fixtures.every((f) => !f.enabled)).toBe(true);
  expect(result.cues[0].tracking).toEqual({ b: transferred('a', 'b'), d: transferred('c', 'd') });
  expect(show).toEqual(before);
});
it('blocks a protected layer, stale acknowledgement, changed optical settings and a rig without fallback', () => {
  const { show, choices, intent, plans } = rig();
  const apply = () => adaptedReplacements(show, choices, plans);
  expect(intent.acknowledged).toContain('layer.iris');
  const prior = [...intent.acknowledged];
  intent.acknowledged.pop();
  expect(apply).toThrow(/optical change/);
  intent.acknowledged = prior;
  const layer = show.cues[0].layers[0];
  layer.program = { origin: 'assistant', fields: { iris: 'operator' } };
  expect(apply).toThrow(/Protected Layer/);
  delete layer.program;
  show.fixtures[0].accessory = { name: 'Diffuser', transmission: 0.9 };
  expect(apply).toThrow(/Equipment/);
  delete show.fixtures[0].accessory;
  show.fixtures.splice(1);
  const { needs } = adaptationPlan(show, 'a', wash, choices);
  expect(needs[0].targets).toEqual([]);
  expect(needs[0].reason).toMatch(/compatible/);
  expect(apply).toThrow();
  expect(show.cues[0].tracking!.a.fixedGobo).toEqual(wheel);
});
