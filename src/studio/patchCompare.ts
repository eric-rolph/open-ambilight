import type { Fixture } from './model';
import { placeFixtures, type Placement } from './patchPlan';

export type RouteScore = {
  policy: Placement['policy'];
  moved: number;
  universes: number;
  last: number;
  error?: string;
};

/** Compare complete plots with identical constraints. A fixture counts as
 * moved only when its starting address changes. Muted rows still use slots. */
export function comparePlacement(fixtures: Fixture[], indices: number[], spec: Placement): RouteScore[] {
  return (['pack', 'preserve', 'holes'] as const).map((policy) => {
    try {
      const next = placeFixtures(fixtures, indices, { ...spec, policy });
      const occupied = new Set<number>();
      let moved = 0,
        last = 0;
      // placeFixtures already compiled and validated this patch. Avoid a
      // third copy of every channel map just to count universes. Only generic
      // RGB and RGBW pixels can continue beyond their starting universe.
      for (let i = 0; i < next.length; i++) {
        const f = next[i];
        if (fixtures[i].dmxUniverse !== f.dmxUniverse || fixtures[i].dmxChannel !== f.dmxChannel) moved++;
        let end = f.dmxUniverse;
        if (!f.personality && f.ledCount > 1) {
          const width = f.profile === 'rgbw' ? 4 : 3;
          const rest = f.ledCount - Math.floor((513 - f.dmxChannel) / width);
          if (rest > 0) end += Math.ceil(rest / Math.floor(512 / width));
        }
        for (let u = f.dmxUniverse; u <= end; u++) occupied.add(u);
        last = Math.max(last, end);
      }
      return { policy, moved, universes: occupied.size, last };
    } catch (e) {
      const error = e instanceof Error ? e.message : 'Unable to place the selection.';
      return { policy, moved: 0, universes: 0, last: 0, error };
    }
  });
}
