import { expect, it } from 'vitest';
import { neutralArc } from '../arcLook';
import { cadMarkReview } from '../cadMarkReview';
import { chooseProductionCues, prepareProduction } from '../cadProduction';
import { markReview } from '../markReview';
import { markStudy } from '../markStudy';
import { planMarks } from '../marks';
import { createStackDemo } from '../stackRecipes';

function rehearsal() {
  const show = markStudy(createStackDemo());
  // Make the gap depend on the score instead of a persistent blackout.
  for (const cue of show.cues.slice(1, 3)) {
    delete cue.balance;
    delete cue.program;
    for (const layer of cue.layers) {
      layer.level = 0;
      delete layer.program;
    }
  }
  show.cues[2].callNumber = 3.75;
  show.cues[3].callNumber = 4.5;
  return show;
}

it('reports moves lost on a kept destination and clears stale warnings after keeping the earlier darkness', () => {
  const original = rehearsal();
  expect(planMarks(original).filter((p) => p.status === 'ready')).toHaveLength(16);
  const review = prepareProduction(original, new Map(), 'prism');
  const held = chooseProductionCues(review, new Set([3]));
  expect(held.cues[3]).toEqual(original.cues[3]);
  const result = cadMarkReview(review.equipment, held);
  expect(result).toMatchObject({ changed: 16, warnings: 16 });
  expect(result.destinations).toMatchObject([{ label: 'Cue 4.5 · Gold crossing', issues: 16, index: 3 }]);
  expect(result.fields(3)).toHaveLength(3);
  expect(result.fields(3).every((r) => r.after.includes('Still lit in the previous cue'))).toBe(true);
  expect(result.fields(3)[1].before).toContain('From cue 3.75');
  const restored = chooseProductionCues(review, new Set([1, 2]));
  const updated = cadMarkReview(review.equipment, restored);
  expect(updated).toMatchObject({ changed: 0, warnings: 0, destinations: [] });
  expect(updated.fields(3)).toEqual([]);
});

it('checks an unchanged locked destination and distinguishes existing warnings from new changes', () => {
  const original = rehearsal();
  original.cues[3].arc = { ...neutralArc(), locked: true };
  const review = prepareProduction(original, new Map(), 'velvet');
  expect(review.changed.has(3)).toBe(false);
  expect(cadMarkReview(review.equipment, review.show).warnings).toBe(16);
  const same = cadMarkReview(review.show, review.show);
  expect(same.warnings).toBe(16);
  expect(same.changed).toBe(0);
  expect(same.fields(3)).toEqual([]);
  expect(markReview(review.show, review.show).size).toBe(0);
});

it('reports the live stack timing even when the move still fits the timeline', () => {
  const original = rehearsal();
  const proposed = structuredClone(original);
  proposed.cues[3].trigger = { kind: 'time', value: 0.5 };
  expect(planMarks(proposed).every((p) => p.status === 'ready')).toBe(true);
  const result = cadMarkReview(original, proposed);
  expect(result.fields(3).some((r) => r.after.includes('Live GO'))).toBe(true);
  expect(result.warnings).toBeGreaterThan(0);
  expect(result.changed).toBe(result.warnings);
});
