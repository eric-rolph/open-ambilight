import { expect, it } from 'vitest';
import type { BeamSpot } from '../cadBeam';
import { fitBeams, deckPoint, outsideDeck } from '../cadBeamView';

const deck = { width: 34, depth: 20 };
const beam: BeamSpot = {
  state: 'Test',
  lit: true,
  hit: { x: 5.3, depth: 1.8 },
  ellipse: { x: 5.3, depth: 1.6, angle: Math.PI / 3, width: 4.5, length: 6 },
};

it('keeps a tilted pool and the preview visible across the front edge without accepting off-deck marks', () => {
  const draft = { ...beam, ellipse: { ...beam.ellipse!, x: 2, depth: 1 } };
  const area = fitBeams(deck, beam, beam, draft);
  expect(outsideDeck(deck, area)).toBe(true);
  expect(area.width / area.depth).toBeCloseTo(deck.width / deck.depth);
  expect(deckPoint(deck, area, 0, 0)).toEqual({ x: 0, depth: 0 });
  for (const { x, depth, angle, width, length } of [beam.ellipse!, draft.ellipse]) {
    for (let i = 0; i < 360; i += 5) {
      const u = (length * Math.cos((i * Math.PI) / 180)) / 2,
        v = (width * Math.sin((i * Math.PI) / 180)) / 2;
      const px = x + u * Math.cos(angle) - v * Math.sin(angle);
      const pz = depth + u * Math.sin(angle) + v * Math.cos(angle);
      expect(px).toBeGreaterThan(area.left);
      expect(px).toBeLessThan(area.left + area.width);
      expect(pz).toBeGreaterThan(area.front);
      expect(pz).toBeLessThan(area.front + area.depth);
    }
  }
});

it('frames both distant corners and caps extreme grazing views', () => {
  const far = { ...beam, hit: { x: 34, depth: 20 }, ellipse: undefined };
  const area = fitBeams(deck, beam, far);
  expect(deckPoint(deck, area, 1, 1)).toEqual({ x: 34, depth: 20 });
  const grazing = { ...beam, ellipse: { ...beam.ellipse!, length: 900 } };
  expect(fitBeams(deck, beam, grazing)).toEqual({ ...deck, left: 0, front: 0 });
  expect(fitBeams(deck, beam, { state: 'Off', lit: false })).toEqual({ ...deck, left: 0, front: 0 });
});
