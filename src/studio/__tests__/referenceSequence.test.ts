import { expect, it } from 'vitest';
import { filmStudy } from '../referenceStudies';
import { compareVisual } from '../referenceMetrics';
import { fitContinuousShots, type FitOption } from '../referenceSequence';

function pick(level: number, cut = false): FitOption {
  const first = filmStudy('cabin').frames[0];
  const target = { ...first.visual, level: 0.5 };
  const visual = { ...target, level };
  return { frame: { ...first, visual: target, cut }, visual, gap: compareVisual(target, visual) };
}

it('keeps the draft if a brighter still would spoil the change into a locked look', () => {
  const dim = pick(0.25), bright = pick(0.5), locked = pick(0.25);
  locked.frame.locked = true;
  expect(fitContinuousShots([[dim, bright], [locked]])).toEqual([dim, locked]);
});

it('optimizes both ends together and allows a fresh choice across a camera cut', () => {
  const dim = pick(0.25), bright = pick(0.5), middle = pick(0.38);
  const cut = pick(0.25, true), reset = pick(0.5, true);
  expect(fitContinuousShots([[dim, bright, middle], [dim, middle], [cut, reset]])).toEqual([
    middle, middle, reset,
  ]);
});

it('selects the closest isolated still, keeps ties stable and handles no frames', () => {
  const a = pick(0.32), b = pick(0.5);
  expect(fitContinuousShots([[a, b, pick(0.5)]])[0]).toBe(b);
  expect(fitContinuousShots([])).toEqual([]);
});
